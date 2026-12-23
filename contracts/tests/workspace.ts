import { LiteSVM, FailedTransactionMetadata } from "litesvm";
import * as anchor from "@coral-xyz/anchor";
import BN from "bn.js";
import { expect } from "chai";
import { PublicKey } from "@solana/web3.js";
import {
  AccountRole,
  address,
  generateKeyPairSigner,
  getAddressCodec,
  getProgramDerivedAddress,
  lamports,
  createTransactionMessage,
  setTransactionMessageFeePayerSigner,
  appendTransactionMessageInstructions,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import type { Address } from "@solana/kit";
import fs from "fs";
import path from "path";

const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
const TOKEN_PROGRAM = address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM = address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const SOL = 1_000_000_000n;
const DAY = 86_400;
const ANNUAL_FEE = 150_000_000n;

type Signer = Awaited<ReturnType<typeof generateKeyPairSigner>>;

describe("deadbolt vault", () => {
  const idl = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), "target/idl/workspace.json"), "utf8")
  );
  const coder = new anchor.BorshCoder(idl);
  const programAddress = address(idl.address);
  const addressCodec = getAddressCodec();

  let svm: LiteSVM;
  let admin: Signer;
  let configPDA: Address;
  let partner: Signer;
  let vaultCounter = 1;

  const w = (a: Address) => ({ address: a, role: AccountRole.WRITABLE });
  const r = (a: Address) => ({ address: a, role: AccountRole.READONLY });
  const ws = (s: Signer) => ({ address: s.address, role: AccountRole.WRITABLE_SIGNER, signer: s });
  const rs = (s: Signer) => ({ address: s.address, role: AccountRole.READONLY_SIGNER, signer: s });

  async function buildTx(ixs: any[], payer: Signer) {
    const msg = appendTransactionMessageInstructions(
      ixs,
      setTransactionMessageFeePayerSigner(payer, createTransactionMessage({ version: 0 }))
    );
    const withLifetime = svm.setTransactionMessageLifetimeUsingLatestBlockhash(msg as any);
    return signTransactionMessageWithSigners(withLifetime as any, { abortSignal: undefined } as any);
  }

  async function sendIx(ix: any | any[], payer: Signer) {
    const tx = await buildTx(Array.isArray(ix) ? ix : [ix], payer);
    const res = svm.sendTransaction(tx as any);
    if (res instanceof FailedTransactionMetadata) {
      throw new Error(res.meta().prettyLogs());
    }
    svm.expireBlockhash();
    return res;
  }

  async function expectAnyFailure(ix: any, payer: Signer) {
    const tx = await buildTx([ix], payer);
    const res = svm.simulateTransaction(tx as any);
    expect(res).to.be.instanceOf(FailedTransactionMetadata);
  }

  async function expectFailure(ix: any, payer: Signer, includes: string) {
    const tx = await buildTx([ix], payer);
    const res = svm.simulateTransaction(tx as any);
    expect(res).to.be.instanceOf(FailedTransactionMetadata);
    const logText = (res as FailedTransactionMetadata).meta().logs().join("\n");
    expect(logText).to.include(includes);
  }

  function fetchAccount<T = any>(name: string, addr: Address): T {
    const acc = svm.getAccount(addr);
    if (!acc || ("exists" in acc && !(acc as any).exists)) {
      throw new Error(`Missing account ${name} at ${addr}`);
    }
    return coder.accounts.decode(name, Buffer.from((acc as any).data)) as T;
  }

  function toAddressString(value: any): string {
    if (value === null || value === undefined) return "";
    if (typeof value === "string") return value;
    if (value instanceof Uint8Array) return addressCodec.decode(value);
    if (value && typeof value.toBase58 === "function") return value.toBase58();
    return addressCodec.decode(Uint8Array.from(value));
  }

  function bal(a: Address): bigint {
    return BigInt(svm.getBalance(a) ?? 0n);
  }

  function now(): number {
    return Number(svm.getClock().unixTimestamp);
  }

  function advance(seconds: number) {
    const clock = svm.getClock();
    clock.unixTimestamp = clock.unixTimestamp + BigInt(seconds);
    svm.setClock(clock);
  }

  async function funded(sol = 100n): Promise<Signer> {
    const s = await generateKeyPairSigner();
    svm.airdrop(s.address, lamports(sol * SOL));
    return s;
  }

  async function configFor(authority: Address): Promise<Address> {
    const [pda] = await getProgramDerivedAddress({
      programAddress,
      seeds: [new TextEncoder().encode("config"), addressCodec.encode(authority)],
    });
    return pda;
  }

  async function vaultFor(owner: Address, id: number): Promise<Address> {
    const [pda] = await getProgramDerivedAddress({
      programAddress,
      seeds: [
        new TextEncoder().encode("vault"),
        addressCodec.encode(owner),
        new BN(id).toArrayLike(Buffer, "le", 8),
      ],
    });
    return pda;
  }

  async function tierFor(partnerAddr: Address, config: Address = configPDA): Promise<Address> {
    const [pda] = await getProgramDerivedAddress({
      programAddress,
      seeds: [new TextEncoder().encode("partner"), addressCodec.encode(config), addressCodec.encode(partnerAddr)],
    });
    return pda;
  }

  async function closedFor(vault: Address): Promise<Address> {
    const [pda] = await getProgramDerivedAddress({
      programAddress,
      seeds: [new TextEncoder().encode("closed"), addressCodec.encode(vault)],
    });
    return pda;
  }

  async function ataFor(owner: Address, mint: Address): Promise<Address> {
    const [pda] = await getProgramDerivedAddress({
      programAddress: ATA_PROGRAM,
      seeds: [addressCodec.encode(owner), addressCodec.encode(TOKEN_PROGRAM), addressCodec.encode(mint)],
    });
    return pda;
  }

  function initConfigIx(authority: Signer, config: Address, fee: bigint, bps: number) {
    return {
      programAddress,
      accounts: [w(config), ws(authority), r(SYSTEM_PROGRAM)],
      data: coder.instruction.encode("initialize_config", {
        annual_fee_lamports: new BN(fee.toString()),
        partner_bps: bps,
      }),
    };
  }

  function assignOwnerIx(account: Signer, owner: Address) {
    const data = Buffer.alloc(36);
    data.writeUInt32LE(1, 0);
    data.set(addressCodec.encode(owner), 4);
    return {
      programAddress: SYSTEM_PROGRAM,
      accounts: [ws(account)],
      data,
    };
  }

  function transferLamportsIx(from: Signer, to: Address, amount: bigint) {
    const data = Buffer.alloc(12);
    data.writeUInt32LE(2, 0);
    data.writeBigUInt64LE(amount, 4);
    return {
      programAddress: SYSTEM_PROGRAM,
      accounts: [ws(from), w(to)],
      data,
    };
  }

  interface VaultSetup {
    owner: Signer;
    backup: Signer;
    safe: Signer;
    vault: Address;
    id: number;
    partnerKey: Address | null;
    tier: Address;
  }

  async function createVaultIx(
    owner: Signer,
    vault: Address,
    id: number,
    backup: Address,
    safe: Address,
    partnerWallet: Address | null,
    timeout: number,
    deposit: bigint,
    partnerAccount?: Address,
    opts?: {
      config?: Address;
      platformTreasury?: Address;
      maxAnnualFeeLamports?: bigint;
      maxRescueFeeBps?: number;
    }
  ) {
    const config = opts?.config ?? configPDA;
    const platformTreasury = opts?.platformTreasury ?? admin.address;
    const partnerAcc = partnerAccount ?? partnerWallet ?? admin.address;
    const tier = await tierFor(partnerAcc, config);
    const closedMarker = await closedFor(vault);
    return {
      programAddress,
      accounts: [
        ws(owner),
        r(config),
        w(vault),
        w(platformTreasury),
        w(partnerAcc),
        r(SYSTEM_PROGRAM),
        r(tier),
        r(closedMarker),
      ],
      data: coder.instruction.encode("create_vault", {
        vault_id: new BN(id),
        backup_wallet: new PublicKey(backup),
        safe_wallet: new PublicKey(safe),
        partner_wallet: partnerWallet ? new PublicKey(partnerWallet) : null,
        timeout_seconds: new BN(timeout),
        initial_deposit_lamports: new BN(deposit.toString()),
        max_annual_fee_lamports: new BN((opts?.maxAnnualFeeLamports ?? 1_000_000_000n).toString()),
        max_rescue_fee_bps: opts?.maxRescueFeeBps ?? 500,
      }),
    };
  }

  async function setupVault(
    opts: { partner?: boolean; partnerAddr?: Address; deposit?: bigint; timeout?: number } = {}
  ): Promise<VaultSetup> {
    const owner = await funded();
    const backup = await funded(1n);
    const safe = await funded(1n);
    const id = vaultCounter++;
    const vault = await vaultFor(owner.address, id);
    const partnerKey = opts.partnerAddr ?? (opts.partner ? partner.address : null);
    const tier = await tierFor(partnerKey ?? admin.address, configPDA);
    await sendIx(
      await createVaultIx(
        owner,
        vault,
        id,
        backup.address,
        safe.address,
        partnerKey,
        opts.timeout ?? 7 * DAY,
        opts.deposit ?? 5n * SOL
      ),
      owner
    );
    return { owner, backup, safe, vault, id, partnerKey, tier };
  }

  function feeAccounts(v: VaultSetup) {
    return [w(admin.address), w(v.partnerKey ?? admin.address)];
  }

  const VAULT_SPACE = 8 + 246;
  const CAP = 10n * SOL;

  function vaultRent(): bigint {
    return BigInt(svm.minimumBalanceForRentExemption(BigInt(VAULT_SPACE)));
  }

  function markerRent(): bigint {
    return BigInt(svm.minimumBalanceForRentExemption(BigInt(8 + 41)));
  }

  function isClosed(a: Address): boolean {
    const acc = svm.getAccount(a) as any;
    return !acc || ("exists" in acc && !acc.exists) || BigInt(acc.lamports ?? 0) === 0n;
  }

  async function closeVaultIx(signer: Signer, v: VaultSetup, extra: Address[] = [], safeOverride?: Address) {
    const closedMarker = await closedFor(v.vault);
    return {
      programAddress,
      accounts: [
        ws(signer),
        r(configPDA),
        w(v.vault),
        w(safeOverride ?? v.safe.address),
        ...feeAccounts(v),
        r(v.tier),
        w(closedMarker),
        r(TOKEN_PROGRAM),
        r(SYSTEM_PROGRAM),
        ...extra.map(w),
      ],
      data: coder.instruction.encode("close_vault", {}),
    };
  }

  function killSwitchIx(signer: Signer, v: VaultSetup) {
    return {
      programAddress,
      accounts: [ws(signer), r(configPDA), w(v.vault), w(v.safe.address), w(admin.address)],
      data: coder.instruction.encode("trigger_kill_switch", {}),
    };
  }

  function updateFeesIx(signer: Signer, fee: bigint | null, rescueBps: number | null) {
    return {
      programAddress,
      accounts: [w(configPDA), rs(signer)],
      data: coder.instruction.encode("update_config", {
        new_treasury: null,
        annual_fee_lamports: fee === null ? null : new BN(fee.toString()),
        partner_bps: null,
        new_admin: null,
        rescue_fee_bps: rescueBps,
      }),
    };
  }

  before(async () => {
    svm = new LiteSVM()
      .withSysvars()
      .withBuiltins()
      .withTransactionHistory(0n)
      .withLogBytesLimit(256n * 1024n);
    const anySvm: any = svm;
    if (typeof anySvm.withDefaultPrograms === "function") {
      svm = anySvm.withDefaultPrograms();
    }
    svm.addProgramFromFile(programAddress, "target/deploy/workspace.so");

    const clock = svm.getClock();
    clock.unixTimestamp = BigInt(Math.floor(Date.now() / 1000));
    svm.setClock(clock);

    admin = await funded(10n);
    partner = await funded(1n);
    configPDA = await configFor(admin.address);
    await sendIx(initConfigIx(admin, configPDA, ANNUAL_FEE, 3000), admin);
  });

  describe("config", () => {
    it("initializes config with admin as treasury", () => {
      const cfg = fetchAccount("Config", configPDA);
      expect(toAddressString(cfg.admin)).to.equal(admin.address);
      expect(toAddressString(cfg.platform_treasury)).to.equal(admin.address);
      expect(toAddressString(cfg.authority)).to.equal(admin.address);
      expect(cfg.annual_fee_lamports.toString()).to.equal(ANNUAL_FEE.toString());
      expect(Number(cfg.partner_bps)).to.equal(3000);
      expect(Number(cfg.rescue_fee_bps)).to.equal(50);
      expect(cfg.is_active).to.equal(true);
      expect(Number(cfg.version)).to.equal(1);
      expect("is_paused" in cfg).to.equal(false);
    });

    it("config account is 119 bytes with version as the last byte", () => {
      const raw = svm.getAccount(configPDA) as any;
      const data = Buffer.from(raw.data);
      expect(data.length).to.equal(8 + 111);
      expect(data[8 + 109]).to.equal(1);
      expect(data[8 + 110]).to.equal(1);
    });

    it("IDL no longer exposes migrate_vault or is_paused", () => {
      const ixNames = idl.instructions.map((i: any) => i.name);
      expect(ixNames).to.not.include("migrate_vault");
      const cfgType = idl.types.find((t: any) => t.name === "Config");
      const fields = cfgType.type.fields.map((f: any) => f.name);
      expect(fields).to.deep.equal([
        "admin",
        "platform_treasury",
        "annual_fee_lamports",
        "partner_bps",
        "rescue_fee_bps",
        "bump",
        "authority",
        "is_active",
        "version",
      ]);
    });

    it("rejects partner_bps above 10000", async () => {
      const other = await funded(5n);
      const cfg = await configFor(other.address);
      await expectFailure(initConfigIx(other, cfg, ANNUAL_FEE, 10001), other, "InvalidBps");
    });

    it("lets admin update config and blocks non-admins", async () => {
      const otherAdmin = await funded(5n);
      const cfg = await configFor(otherAdmin.address);
      await sendIx(initConfigIx(otherAdmin, cfg, ANNUAL_FEE, 3000), otherAdmin);
      const stranger = await funded(1n);
      const newTreasury = await funded(1n);

      const updateIx = (signer: Signer) => ({
        programAddress,
        accounts: [w(cfg), rs(signer), w(newTreasury.address)],
        data: coder.instruction.encode("update_config", {
          new_treasury: new PublicKey(newTreasury.address),
          annual_fee_lamports: new BN(200_000_000),
          partner_bps: 2000,
          new_admin: null,
          rescue_fee_bps: null,
        }),
      });

      await expectFailure(updateIx(stranger), stranger, "Unauthorized");
      await sendIx(updateIx(otherAdmin), otherAdmin);
      const decoded = fetchAccount("Config", cfg);
      expect(toAddressString(decoded.platform_treasury)).to.equal(newTreasury.address);
      expect(decoded.annual_fee_lamports.toString()).to.equal("200000000");
      expect(Number(decoded.partner_bps)).to.equal(2000);
      expect(toAddressString(decoded.admin)).to.equal(otherAdmin.address);
    });

    it("rejects initialize_config when authority is program-owned", async () => {
      const authority = await funded(5n);
      const payer = await funded(5n);
      const cfg = await configFor(authority.address);
      await sendIx(assignOwnerIx(authority, programAddress), authority);
      await expectAnyFailure(initConfigIx(authority, cfg, ANNUAL_FEE, 2000), payer);
    });

    it("rejects update_config treasury set to a reserved system-owned key", async () => {
      const reservedSysvarId = address("Sysvar1111111111111111111111111111111111111");
      const ix = {
        programAddress,
        accounts: [w(configPDA), rs(admin), w(reservedSysvarId)],
        data: coder.instruction.encode("update_config", {
          new_treasury: new PublicKey(reservedSysvarId),
          annual_fee_lamports: null,
          partner_bps: null,
          new_admin: null,
          rescue_fee_bps: null,
        }),
      };
      await expectFailure(ix, admin, "InvalidWallet");
    });

    it("rejects update_config treasury set to a vault PDA", async () => {
      const v = await setupVault({ deposit: SOL });
      const ix = {
        programAddress,
        accounts: [w(configPDA), rs(admin), w(v.vault)],
        data: coder.instruction.encode("update_config", {
          new_treasury: new PublicKey(v.vault),
          annual_fee_lamports: null,
          partner_bps: null,
          new_admin: null,
          rescue_fee_bps: null,
        }),
      };
      await expectFailure(ix, admin, "InvalidWallet");
    });

    it("rejects update_config treasury set to a program-owned account", async () => {
      const rogueTreasury = await funded(5n);
      await sendIx(assignOwnerIx(rogueTreasury, programAddress), rogueTreasury);
      const ix = {
        programAddress,
        accounts: [w(configPDA), rs(admin), w(rogueTreasury.address)],
        data: coder.instruction.encode("update_config", {
          new_treasury: new PublicKey(rogueTreasury.address),
          annual_fee_lamports: null,
          partner_bps: null,
          new_admin: null,
          rescue_fee_bps: null,
        }),
      };
      await expectFailure(ix, admin, "InvalidWallet");
    });

    it("updates rescue_fee_bps up to 500 and rejects 501", async () => {
      const a = await funded(5n);
      const cfg = await configFor(a.address);
      await sendIx(initConfigIx(a, cfg, ANNUAL_FEE, 2000), a);
      const ix = (bps: number) => ({
        programAddress,
        accounts: [w(cfg), rs(a)],
        data: coder.instruction.encode("update_config", {
          new_treasury: null,
          annual_fee_lamports: null,
          partner_bps: null,
          new_admin: null,
          rescue_fee_bps: bps,
        }),
      });
      await expectFailure(ix(501), a, "InvalidBps");
      await sendIx(ix(500), a);
      const decoded = fetchAccount("Config", cfg);
      expect(Number(decoded.rescue_fee_bps)).to.equal(500);
      expect(Number(decoded.partner_bps)).to.equal(2000);
    });
  });

  describe("partner tiers", () => {
    const setTierIx = (
      signer: Signer,
      tier: Address,
      partnerWallet: Address,
      bps: number,
      config: Address = configPDA
    ) => ({
      programAddress,
      accounts: [r(config), w(tier), ws(signer), r(SYSTEM_PROGRAM)],
      data: coder.instruction.encode("set_partner_tier", {
        partner_wallet: new PublicKey(partnerWallet),
        custom_bps: bps,
      }),
    });

    const clearTierIx = (signer: Signer, tier: Address, partnerWallet: Address, config: Address = configPDA) => ({
      programAddress,
      accounts: [r(config), w(tier), ws(signer)],
      data: coder.instruction.encode("clear_partner_tier", {
        partner_wallet: new PublicKey(partnerWallet),
      }),
    });

    it("custom tier 2500 bps pays partner 25% on create_vault", async () => {
      const p = await funded(1n);
      const tier = await tierFor(p.address);
      await sendIx(setTierIx(admin, tier, p.address, 2500), admin);
      const t = fetchAccount("PartnerTier", tier);
      expect(toAddressString(t.partner_wallet)).to.equal(p.address);
      expect(Number(t.custom_bps)).to.equal(2500);
      expect(t.is_active).to.equal(true);

      const pBefore = bal(p.address);
      const tBefore = bal(admin.address);
      await setupVault({ partnerAddr: p.address });
      expect(bal(p.address) - pBefore).to.equal(37_500_000n);
      expect(bal(admin.address) - tBefore).to.equal(112_500_000n);
    });

    it("clear_partner_tier closes the tier and reverts to config.partner_bps", async () => {
      const p = await funded(1n);
      const tier = await tierFor(p.address);
      await sendIx(setTierIx(admin, tier, p.address, 5000), admin);
      await sendIx(clearTierIx(admin, tier, p.address), admin);
      const acc = svm.getAccount(tier) as any;
      const closed = !acc || ("exists" in acc && !acc.exists) || BigInt(acc.lamports ?? 0) === 0n;
      expect(closed).to.equal(true);

      const pBefore = bal(p.address);
      await setupVault({ partnerAddr: p.address });
      expect(bal(p.address) - pBefore).to.equal(45_000_000n);
    });

    it("custom tier applies to renewal on check-in", async () => {
      const p = await funded(1n);
      const tier = await tierFor(p.address);
      const v = await setupVault({ partnerAddr: p.address, deposit: 2n * SOL });
      await sendIx(setTierIx(admin, tier, p.address, 1000), admin);
      advance(366 * DAY);
      const pBefore = bal(p.address);
      await sendIx(
        {
          programAddress,
          accounts: [ws(v.owner), r(configPDA), w(v.vault), w(admin.address), w(p.address), r(v.tier), r(SYSTEM_PROGRAM)],
          data: coder.instruction.encode("check_in", {}),
        },
        v.owner
      );
      expect(bal(p.address) - pBefore).to.equal(15_000_000n);
    });

    it("rejects non-admin set_partner_tier", async () => {
      const stranger = await funded(1n);
      const p = await generateKeyPairSigner();
      const tier = await tierFor(p.address);
      await expectFailure(setTierIx(stranger, tier, p.address, 9000), stranger, "Unauthorized");
    });

    it("rejects custom_bps above 10000", async () => {
      const p = await generateKeyPairSigner();
      const tier = await tierFor(p.address);
      await expectFailure(setTierIx(admin, tier, p.address, 10001), admin, "InvalidBps");
    });

    it("rejects a tier PDA belonging to another partner", async () => {
      const p = await funded(1n);
      const other = await generateKeyPairSigner();
      const owner = await funded();
      const b = await generateKeyPairSigner();
      const s = await generateKeyPairSigner();
      const vault = await vaultFor(owner.address, 5555);
      const ix = await createVaultIx(owner, vault, 5555, b.address, s.address, p.address, DAY, 0n);
      ix.accounts[6] = r(await tierFor(other.address));
      await expectFailure(ix, owner, "ConstraintSeeds");
    });

    it("scopes partner tiers per config so one config cannot use or overwrite another config tier", async () => {
      const partnerWallet = await funded(1n);
      const adminA = await funded(5n);
      const adminB = await funded(5n);
      const cfgA = await configFor(adminA.address);
      const cfgB = await configFor(adminB.address);
      await sendIx(initConfigIx(adminA, cfgA, ANNUAL_FEE, 1000), adminA);
      await sendIx(initConfigIx(adminB, cfgB, ANNUAL_FEE, 3000), adminB);

      const tierA = await tierFor(partnerWallet.address, cfgA);
      await sendIx(setTierIx(adminA, tierA, partnerWallet.address, 4500, cfgA), adminA);

      const owner = await funded();
      const backup = await funded(1n);
      const safe = await funded(1n);
      const vault = await vaultFor(owner.address, 8080);
      const partnerBefore = bal(partnerWallet.address);
      const treasuryBefore = bal(adminB.address);
      await sendIx(
        await createVaultIx(
          owner,
          vault,
          8080,
          backup.address,
          safe.address,
          partnerWallet.address,
          DAY,
          0n,
          undefined,
          { config: cfgB, platformTreasury: adminB.address, maxAnnualFeeLamports: ANNUAL_FEE, maxRescueFeeBps: 50 }
        ),
        owner
      );
      const expectedPartnerShare = (ANNUAL_FEE * 3000n) / 10000n;
      const expectedTreasuryShare = ANNUAL_FEE - expectedPartnerShare;
      expect(bal(partnerWallet.address) - partnerBefore).to.equal(expectedPartnerShare);
      expect(bal(adminB.address) - treasuryBefore).to.equal(expectedTreasuryShare);

      await expectFailure(clearTierIx(adminB, tierA, partnerWallet.address, cfgB), adminB, "ConstraintSeeds");
    });
  });

  describe("create_vault", () => {
    it("creates a vault without partner, 100% fee to treasury", async () => {
      const before = bal(admin.address);
      const v = await setupVault({ deposit: 2n * SOL });
      expect(bal(admin.address) - before).to.equal(ANNUAL_FEE);

      const vault = fetchAccount("Vault", v.vault);
      expect(toAddressString(vault.owner)).to.equal(v.owner.address);
      expect(toAddressString(vault.backup_wallet)).to.equal(v.backup.address);
      expect(toAddressString(vault.safe_wallet)).to.equal(v.safe.address);
      expect(vault.partner_wallet).to.equal(null);
      expect(vault.is_active).to.equal(true);
      expect(vault.swept_to).to.equal(null);
      expect(vault.paid_until.toNumber() - vault.created_at.toNumber()).to.equal(365 * DAY);
      expect(bal(v.vault) > 2n * SOL).to.equal(true);

      const raw = svm.getAccount(v.vault) as any;
      const data = Buffer.from(raw.data);
      expect(addressCodec.decode(data.subarray(8, 40))).to.equal(v.owner.address);
      expect(addressCodec.decode(data.subarray(40, 72))).to.equal(v.backup.address);
      expect(addressCodec.decode(data.subarray(72, 104))).to.equal(v.safe.address);
    });

    it("splits year-1 fee 30/70 with partner", async () => {
      const tBefore = bal(admin.address);
      const pBefore = bal(partner.address);
      const v = await setupVault({ partner: true });
      expect(bal(partner.address) - pBefore).to.equal(45_000_000n);
      expect(bal(admin.address) - tBefore).to.equal(105_000_000n);
      const vault = fetchAccount("Vault", v.vault);
      expect(toAddressString(vault.partner_wallet)).to.equal(partner.address);
    });

    it("rejects timeout below sixty seconds", async () => {
      const owner = await funded();
      const b = await generateKeyPairSigner();
      const s = await generateKeyPairSigner();
      const vault = await vaultFor(owner.address, 999);
      await expectFailure(
        await createVaultIx(owner, vault, 999, b.address, s.address, null, 59, 0n),
        owner,
        "InvalidTimeout"
      );
    });

    it("accepts a sixty second timeout", async () => {
      const owner = await funded();
      const b = await generateKeyPairSigner();
      const s = await generateKeyPairSigner();
      const vault = await vaultFor(owner.address, 997);
      await sendIx(
        await createVaultIx(owner, vault, 997, b.address, s.address, null, 60, 0n),
        owner
      );
      const v = fetchAccount("Vault", vault);
      expect(v.timeout_seconds.toNumber()).to.equal(60);
    });

    it("rejects backup wallet equal to owner", async () => {
      const owner = await funded();
      const s = await generateKeyPairSigner();
      const vault = await vaultFor(owner.address, 998);
      await expectFailure(
        await createVaultIx(owner, vault, 998, owner.address, s.address, null, DAY, 0n),
        owner,
        "InvalidWallet"
      );
    });

    it("accepts an initial deposit of exactly 10 SOL", async () => {
      const v = await setupVault({ deposit: CAP });
      expect(bal(v.vault) - vaultRent()).to.equal(CAP);
    });

    it("rejects an initial deposit of 10 SOL + 1 lamport", async () => {
      const owner = await funded();
      const b = await generateKeyPairSigner();
      const s = await generateKeyPairSigner();
      const vault = await vaultFor(owner.address, 7771);
      await expectFailure(
        await createVaultIx(owner, vault, 7771, b.address, s.address, null, DAY, CAP + 1n),
        owner,
        "DepositCapExceeded"
      );
    });

    it("rejects mismatched partner account", async () => {
      const owner = await funded();
      const b = await generateKeyPairSigner();
      const s = await generateKeyPairSigner();
      const wrong = await generateKeyPairSigner();
      const vault = await vaultFor(owner.address, 997);
      await expectFailure(
        await createVaultIx(owner, vault, 997, b.address, s.address, partner.address, DAY, 0n, wrong.address),
        owner,
        "InvalidFeeRecipient"
      );
    });

    it("rejects create_vault when annual fee exceeds max_annual_fee_lamports", async () => {
      const owner = await funded();
      const b = await generateKeyPairSigner();
      const s = await generateKeyPairSigner();
      const vault = await vaultFor(owner.address, 7772);
      await expectFailure(
        await createVaultIx(owner, vault, 7772, b.address, s.address, null, DAY, 0n, undefined, {
          maxAnnualFeeLamports: ANNUAL_FEE - 1n,
          maxRescueFeeBps: 50,
        }),
        owner,
        "FeeSlippageExceeded"
      );
    });

    it("rejects create_vault when rescue fee exceeds max_rescue_fee_bps", async () => {
      const owner = await funded();
      const b = await generateKeyPairSigner();
      const s = await generateKeyPairSigner();
      const vault = await vaultFor(owner.address, 7773);
      await expectFailure(
        await createVaultIx(owner, vault, 7773, b.address, s.address, null, DAY, 0n, undefined, {
          maxAnnualFeeLamports: ANNUAL_FEE,
          maxRescueFeeBps: 49,
        }),
        owner,
        "FeeSlippageExceeded"
      );
    });

    it("handles sub-rent fee dust for zero-lamport recipients without failing", async () => {
      const cfgAdmin = await funded(5n);
      const cfg = await configFor(cfgAdmin.address);
      await sendIx(initConfigIx(cfgAdmin, cfg, 2n, 5000), cfgAdmin);

      const zeroTreasury = await generateKeyPairSigner();
      const setTreasuryIx = {
        programAddress,
        accounts: [w(cfg), rs(cfgAdmin), w(zeroTreasury.address)],
        data: coder.instruction.encode("update_config", {
          new_treasury: new PublicKey(zeroTreasury.address),
          annual_fee_lamports: null,
          partner_bps: null,
          new_admin: null,
          rescue_fee_bps: null,
        }),
      };
      await sendIx(setTreasuryIx, cfgAdmin);

      const owner = await funded();
      const backup = await funded(1n);
      const safe = await funded(1n);
      const zeroPartner = await generateKeyPairSigner();
      const vault = await vaultFor(owner.address, 7774);

      await sendIx(
        await createVaultIx(
          owner,
          vault,
          7774,
          backup.address,
          safe.address,
          zeroPartner.address,
          DAY,
          0n,
          undefined,
          {
            config: cfg,
            platformTreasury: zeroTreasury.address,
            maxAnnualFeeLamports: 2n,
            maxRescueFeeBps: 50,
          }
        ),
        owner
      );

      const created = fetchAccount("Vault", vault);
      expect(created.locked_annual_fee.toString()).to.equal("2");
      expect(bal(zeroTreasury.address)).to.equal(0n);
      expect(bal(zeroPartner.address)).to.equal(0n);
    });

    it("rejects create_vault with safe, backup, or partner set to vault PDA itself", async () => {
      const owner = await funded();
      const valid = await funded(1n);
      const v1 = await vaultFor(owner.address, 7775);
      await expectFailure(
        await createVaultIx(owner, v1, 7775, v1, valid.address, null, DAY, 0n),
        owner,
        "InvalidWallet"
      );
      await expectFailure(
        await createVaultIx(owner, v1, 7775, valid.address, v1, null, DAY, 0n),
        owner,
        "InvalidWallet"
      );
      await expectFailure(
        await createVaultIx(owner, v1, 7775, valid.address, valid.address, v1, DAY, 0n),
        owner,
        "InvalidPartner"
      );
    });
  });

  describe("deposit / withdraw / check-in", () => {
    const depositIx = (depositor: Signer, v: VaultSetup, amount: bigint) => ({
      programAddress,
      accounts: [ws(depositor), r(configPDA), w(v.vault), ...feeAccounts(v), r(SYSTEM_PROGRAM), r(v.tier)],
      data: coder.instruction.encode("deposit", { amount: new BN(amount.toString()) }),
    });

    const withdrawIx = (signer: Signer, v: VaultSetup, amount: bigint, safeOverride?: Address) => ({
      programAddress,
      accounts: [
        ws(signer),
        r(configPDA),
        w(v.vault),
        w(safeOverride ?? v.safe.address),
        ...feeAccounts(v),
        r(SYSTEM_PROGRAM),
        r(v.tier),
      ],
      data: coder.instruction.encode("owner_withdraw", { amount: new BN(amount.toString()) }),
    });

    const checkInIx = (signer: Signer, v: VaultSetup) => ({
      programAddress,
      accounts: [ws(signer), r(configPDA), w(v.vault), ...feeAccounts(v), r(v.tier), r(SYSTEM_PROGRAM)],
      data: coder.instruction.encode("check_in", {}),
    });

    it("anyone can deposit SOL", async () => {
      const v = await setupVault({ deposit: 0n });
      const stranger = await funded(5n);
      const before = bal(v.vault);
      await sendIx(depositIx(stranger, v, SOL), stranger);
      expect(bal(v.vault) - before).to.equal(SOL);
    });

    it("enforces the 10 SOL per-vault cap on deposit", async () => {
      const v = await setupVault({ deposit: 9n * SOL });
      const stranger = await funded(5n);
      await expectFailure(depositIx(stranger, v, SOL + 1n), stranger, "DepositCapExceeded");
      await expectFailure(depositIx(v.owner, v, SOL + 1n), v.owner, "DepositCapExceeded");
      await sendIx(depositIx(stranger, v, SOL), stranger);
      expect(bal(v.vault) - vaultRent()).to.equal(CAP);
      await expectFailure(depositIx(stranger, v, 1n), stranger, "DepositCapExceeded");
    });

    it("rejects zero deposit", async () => {
      const v = await setupVault({ deposit: 0n });
      await expectFailure(depositIx(v.owner, v, 0n), v.owner, "InvalidAmount");
    });

    it("owner withdraw pays out only to the safe wallet with zero fee", async () => {
      const v = await setupVault({ deposit: 3n * SOL });
      const before = bal(v.vault);
      const sBefore = bal(v.safe.address);
      const oBefore = bal(v.owner.address);
      const tBefore = bal(admin.address);
      await sendIx(withdrawIx(v.owner, v, SOL), v.owner);
      expect(before - bal(v.vault)).to.equal(SOL);
      expect(bal(v.safe.address) - sBefore).to.equal(SOL);
      expect(oBefore - bal(v.owner.address)).to.equal(5000n);
      expect(bal(admin.address)).to.equal(tBefore);
    });

    it("owner withdraw rejects the owner wallet as safe_wallet", async () => {
      const v = await setupVault({ deposit: 2n * SOL });
      await expectFailure(withdrawIx(v.owner, v, SOL, v.owner.address), v.owner, "InvalidWallet");
    });

    it("owner withdraw rejects a third-party address as safe_wallet", async () => {
      const v = await setupVault({ deposit: 2n * SOL });
      const attacker = await generateKeyPairSigner();
      await expectFailure(withdrawIx(v.owner, v, SOL, attacker.address), v.owner, "InvalidWallet");
    });

    it("rejects over-withdrawal", async () => {
      const v = await setupVault({ deposit: SOL });
      await expectFailure(withdrawIx(v.owner, v, 2n * SOL), v.owner, "InsufficientVaultBalance");
    });

    it("rejects withdrawal by non-owner", async () => {
      const v = await setupVault({ deposit: SOL });
      const stranger = await funded(1n);
      await expectFailure(withdrawIx(stranger, v, 1000n), stranger, "Unauthorized");
    });

    it("check-in updates timestamp and auto-renews from vault balance", async () => {
      const v = await setupVault({ partner: true, deposit: 2n * SOL });
      const vBefore = fetchAccount("Vault", v.vault);
      advance(366 * DAY);
      const vaultBal = bal(v.vault);
      const tBefore = bal(admin.address);
      const pBefore = bal(partner.address);
      await sendIx(checkInIx(v.owner, v), v.owner);
      const after = fetchAccount("Vault", v.vault);
      expect(after.last_check_in.toNumber()).to.equal(now());
      expect(after.paid_until.toNumber()).to.equal(vBefore.paid_until.toNumber() + 365 * DAY);
      expect(vaultBal - bal(v.vault)).to.equal(ANNUAL_FEE);
      expect(bal(partner.address) - pBefore).to.equal(45_000_000n);
      expect(bal(admin.address) - tBefore).to.equal(105_000_000n);
    });

    it("check-in charges all elapsed annual periods when multiple years are overdue", async () => {
      const v = await setupVault({ partner: true, deposit: 5n * SOL });
      const vBefore = fetchAccount("Vault", v.vault);
      advance(366 * DAY * 2);
      const vaultBal = bal(v.vault);
      const tBefore = bal(admin.address);
      const pBefore = bal(partner.address);
      await sendIx(checkInIx(v.owner, v), v.owner);
      const after = fetchAccount("Vault", v.vault);
      expect(after.paid_until.toNumber()).to.equal(vBefore.paid_until.toNumber() + 2 * 365 * DAY);
      expect(vaultBal - bal(v.vault)).to.equal(2n * ANNUAL_FEE);
      expect(bal(partner.address) - pBefore).to.equal(90_000_000n);
      expect(bal(admin.address) - tBefore).to.equal(210_000_000n);
    });

    it("owner_withdraw collects overdue renewal fees before SOL withdrawal", async () => {
      const v = await setupVault({ partner: true, deposit: 3n * SOL });
      advance(366 * DAY);
      const amount = SOL;
      const vaultBal = bal(v.vault);
      const safeBefore = bal(v.safe.address);
      const tBefore = bal(admin.address);
      const pBefore = bal(partner.address);

      await sendIx(withdrawIx(v.owner, v, amount), v.owner);

      const after = fetchAccount("Vault", v.vault);
      expect(after.last_check_in.toNumber()).to.equal(now());
      expect(vaultBal - bal(v.vault)).to.equal(ANNUAL_FEE + amount);
      expect(bal(v.safe.address) - safeBefore).to.equal(amount);
      expect(bal(partner.address) - pBefore).to.equal(45_000_000n);
      expect(bal(admin.address) - tBefore).to.equal(105_000_000n);
    });

    it("overdue check-in tops up from owner when vault SOL is insufficient", async () => {
      const v = await setupVault({ deposit: 0n });
      const ownerBefore = bal(v.owner.address);
      const tBefore = bal(admin.address);
      advance(366 * DAY);
      await sendIx(checkInIx(v.owner, v), v.owner);
      const after = fetchAccount("Vault", v.vault);
      expect(after.last_check_in.toNumber()).to.equal(now());
      expect(after.paid_until.toNumber()).to.be.greaterThan(now());
      expect(ownerBefore - bal(v.owner.address)).to.equal(ANNUAL_FEE + 5000n);
      expect(bal(admin.address) - tBefore).to.equal(ANNUAL_FEE);
    });

    it("rejects overdue check-in when neither vault nor owner can cover renewal", async () => {
      const v = await setupVault({ deposit: 0n });
      const drain = await funded(1n);
      const ownerFeeBuffer = 5000n + markerRent();
      const ownerBalance = bal(v.owner.address);
      const drainAmount = ownerBalance - ownerFeeBuffer;
      if (drainAmount > 0n) {
        await sendIx(transferLamportsIx(v.owner, drain.address, drainAmount), v.owner);
      }

      const before = fetchAccount("Vault", v.vault);
      advance(366 * DAY);
      await expectFailure(checkInIx(v.owner, v), v.owner, "InsufficientVaultBalance");
      const after = fetchAccount("Vault", v.vault);
      expect(after.last_check_in.toNumber()).to.equal(before.last_check_in.toNumber());
      expect(after.paid_until.toNumber()).to.equal(before.paid_until.toNumber());
    });

    it("overdue owner_withdraw does not confiscate partial-period SOL and stays non-blocking", async () => {
      const v1 = await setupVault({ deposit: 140_000_000n });
      const tBefore1 = bal(admin.address);
      const sBefore1 = bal(v1.safe.address);
      const b1 = fetchAccount("Vault", v1.vault);
      advance(366 * DAY);
      await sendIx(withdrawIx(v1.owner, v1, 140_000_000n), v1.owner);
      expect(bal(v1.safe.address) - sBefore1).to.equal(140_000_000n);
      expect(bal(admin.address)).to.equal(tBefore1);
      expect(fetchAccount("Vault", v1.vault).last_check_in.toNumber()).to.equal(b1.last_check_in.toNumber());

      const v2 = await setupVault({ deposit: 250_000_000n });
      const tBefore2 = bal(admin.address);
      const sBefore2 = bal(v2.safe.address);
      const b2 = fetchAccount("Vault", v2.vault);
      advance(366 * DAY * 2);
      await sendIx(withdrawIx(v2.owner, v2, 100_000_000n), v2.owner);
      expect(bal(admin.address) - tBefore2).to.equal(ANNUAL_FEE);
      expect(bal(v2.safe.address) - sBefore2).to.equal(100_000_000n);
      const a2 = fetchAccount("Vault", v2.vault);
      expect(a2.paid_until.toNumber()).to.equal(b2.paid_until.toNumber() + 365 * DAY);
      expect(a2.last_check_in.toNumber()).to.equal(b2.last_check_in.toNumber());
    });

    it("overdue owner dust deposit does not refresh last_check_in", async () => {
      const v = await setupVault({ deposit: 0n });
      const before = fetchAccount("Vault", v.vault);
      advance(366 * DAY);
      await sendIx(depositIx(v.owner, v, 1n), v.owner);
      const after = fetchAccount("Vault", v.vault);
      expect(after.last_check_in.toNumber()).to.equal(before.last_check_in.toNumber());
      expect(after.paid_until.toNumber()).to.equal(before.paid_until.toNumber());
    });

    it("rejects overdue owner_withdraw when vault has 0 spendable SOL", async () => {
      const v = await setupVault({ deposit: 0n });
      const before = fetchAccount("Vault", v.vault);
      const safeBefore = bal(v.safe.address);
      advance(366 * DAY);
      await expectFailure(withdrawIx(v.owner, v, 1n), v.owner, "InsufficientVaultBalance");
      const after = fetchAccount("Vault", v.vault);
      expect(after.last_check_in.toNumber()).to.equal(before.last_check_in.toNumber());
      expect(after.paid_until.toNumber()).to.equal(before.paid_until.toNumber());
      expect(bal(v.safe.address)).to.equal(safeBefore);
    });
  });

  describe("rescue", () => {
    const killIx = (signer: Signer, v: VaultSetup) => ({
      programAddress,
      accounts: [ws(signer), r(configPDA), w(v.vault), w(v.safe.address), w(admin.address)],
      data: coder.instruction.encode("trigger_kill_switch", {}),
    });

    const claimIx = (caller: Signer, v: VaultSetup) => ({
      programAddress,
      accounts: [rs(caller), r(configPDA), w(v.vault), w(v.backup.address), w(admin.address)],
      data: coder.instruction.encode("claim_expired_vault", {}),
    });

    it("safe wallet triggers kill switch, 99.5% to safe wallet", async () => {
      const v = await setupVault({ deposit: 10n * SOL });
      const rent = BigInt(svm.minimumBalanceForRentExemption(BigInt(8 + 246)));
      const spendable = bal(v.vault) - rent;
      const fee = (spendable * 50n) / 10000n;
      const tBefore = bal(admin.address);
      const sBefore = bal(v.safe.address);
      await sendIx(killIx(v.safe, v), v.safe);
      // safe wallet paid the tx fee (5000 lamports)
      expect(bal(v.safe.address) - sBefore + 5000n).to.equal(spendable - fee);
      expect(bal(admin.address) - tBefore).to.equal(fee);
      expect(bal(v.vault)).to.equal(rent);
      const vault = fetchAccount("Vault", v.vault);
      expect(vault.is_active).to.equal(false);
      expect(toAddressString(vault.swept_to)).to.equal(v.safe.address);
    });

    it("folds waived sub-rent rescue fee into safe wallet when treasury has 0 lamports", async () => {
      const cfgAdmin = await funded(5n);
      const cfg = await configFor(cfgAdmin.address);
      await sendIx(initConfigIx(cfgAdmin, cfg, ANNUAL_FEE, 1500), cfgAdmin);
      const owner = await funded();
      const backup = await funded(1n);
      const safe = await funded(1n);
      const vault = await vaultFor(owner.address, 7776);
      const depositAmt = 10_000_000n; // 0.01 SOL -> 50 bps fee = 50_000 lamports (< 890_880 rent min)
      await sendIx(
        await createVaultIx(owner, vault, 7776, backup.address, safe.address, null, DAY, depositAmt, cfgAdmin.address, {
          config: cfg,
          platformTreasury: cfgAdmin.address,
        }),
        owner
      );

      // Rotate treasury to a fresh 0-lamport wallet so kill-switch fee is sub-rent
      const zeroTreasury = await generateKeyPairSigner();
      await sendIx(
        {
          programAddress,
          accounts: [w(cfg), rs(cfgAdmin), w(zeroTreasury.address)],
          data: coder.instruction.encode("update_config", {
            new_treasury: new PublicKey(zeroTreasury.address),
            annual_fee_lamports: null,
            partner_bps: null,
            new_admin: null,
            rescue_fee_bps: null,
          }),
        },
        cfgAdmin
      );

      const sBefore = bal(safe.address);
      await sendIx(
        {
          programAddress,
          accounts: [ws(owner), r(cfg), w(vault), w(safe.address), w(zeroTreasury.address)],
          data: coder.instruction.encode("trigger_kill_switch", {}),
        },
        owner
      );
      // Entire 0.01 SOL goes to safe_wallet (waived 50_000 lamport fee is not stranded in vault)
      expect(bal(safe.address) - sBefore).to.equal(depositAmt);
      expect(bal(zeroTreasury.address)).to.equal(0n);
      expect(bal(vault)).to.equal(vaultRent());
    });

    it("owner can trigger kill switch; vault then rejects deposits", async () => {
      const v = await setupVault({ deposit: SOL });
      await sendIx(killIx(v.owner, v), v.owner);
      const stranger = await funded(2n);
      await expectFailure(
        {
          programAddress,
          accounts: [ws(stranger), r(configPDA), w(v.vault), ...feeAccounts(v), r(SYSTEM_PROGRAM), r(v.tier)],
          data: coder.instruction.encode("deposit", { amount: new BN(1000) }),
        },
        stranger,
        "VaultInactive"
      );
    });

    it("stranger cannot trigger kill switch", async () => {
      const v = await setupVault({ deposit: SOL });
      const stranger = await funded(1n);
      await expectFailure(killIx(stranger, v), stranger, "Unauthorized");
    });

    it("claim fails before timeout", async () => {
      const v = await setupVault({ deposit: SOL, timeout: 2 * DAY });
      const caller = await funded(1n);
      await expectFailure(claimIx(caller, v), caller, "VaultNotExpired");
    });

    it("anyone can claim an expired vault for the backup wallet", async () => {
      const v = await setupVault({ deposit: 4n * SOL, timeout: 2 * DAY });
      advance(2 * DAY + 10);
      const caller = await funded(1n);
      const rent = BigInt(svm.minimumBalanceForRentExemption(BigInt(8 + 246)));
      const spendable = bal(v.vault) - rent;
      const fee = (spendable * 50n) / 10000n;
      const bBefore = bal(v.backup.address);
      await sendIx(claimIx(caller, v), caller);
      expect(bal(v.backup.address) - bBefore).to.equal(spendable - fee);
      const vault = fetchAccount("Vault", v.vault);
      expect(vault.is_active).to.equal(false);
      expect(toAddressString(vault.swept_to)).to.equal(v.backup.address);
    });
  });

  describe("spl tokens", () => {
    let mintAuth: Signer;
    let mint: Signer;

    function u64le(n: bigint): Uint8Array {
      return new BN(n.toString()).toArrayLike(Buffer, "le", 8);
    }

    function createAtaIx(payer: Signer, owner: Address, ata: Address) {
      return {
        programAddress: ATA_PROGRAM,
        accounts: [ws(payer), w(ata), r(owner), r(mint.address), r(SYSTEM_PROGRAM), r(TOKEN_PROGRAM)],
        data: new Uint8Array([1]),
      };
    }

    async function createNonAtaTokenAccount(payer: Signer, owner: Address): Promise<Address> {
      const tokenAccount = await generateKeyPairSigner();
      const space = 165n;
      const rent = BigInt(svm.minimumBalanceForRentExemption(space));
      const createData = new Uint8Array(4 + 8 + 8 + 32);
      createData.set([0, 0, 0, 0], 0);
      createData.set(u64le(rent), 4);
      createData.set(u64le(space), 12);
      createData.set(addressCodec.encode(TOKEN_PROGRAM), 20);
      const createIx = {
        programAddress: SYSTEM_PROGRAM,
        accounts: [ws(payer), ws(tokenAccount)],
        data: createData,
      };
      const initData = new Uint8Array(1 + 32);
      initData[0] = 18;
      initData.set(addressCodec.encode(owner), 1);
      const initIx = {
        programAddress: TOKEN_PROGRAM,
        accounts: [w(tokenAccount.address), r(mint.address)],
        data: initData,
      };
      await sendIx([createIx, initIx], payer);
      return tokenAccount.address;
    }

    function tokenAmount(a: Address): bigint {
      const acc = svm.getAccount(a) as any;
      if (!acc || ("exists" in acc && !acc.exists)) return 0n;
      return Buffer.from(acc.data).readBigUInt64LE(64);
    }

    before(async () => {
      mintAuth = await funded(10n);
      mint = await generateKeyPairSigner();
      const space = 82n;
      const rent = BigInt(svm.minimumBalanceForRentExemption(space));
      const createData = new Uint8Array(4 + 8 + 8 + 32);
      createData.set([0, 0, 0, 0], 0);
      createData.set(u64le(rent), 4);
      createData.set(u64le(space), 12);
      createData.set(addressCodec.encode(TOKEN_PROGRAM), 20);
      const createIx = {
        programAddress: SYSTEM_PROGRAM,
        accounts: [ws(mintAuth), ws(mint)],
        data: createData,
      };
      const initData = new Uint8Array(1 + 1 + 32 + 1);
      initData[0] = 20;
      initData[1] = 6;
      initData.set(addressCodec.encode(mintAuth.address), 2);
      initData[34] = 0;
      const initIx = { programAddress: TOKEN_PROGRAM, accounts: [w(mint.address)], data: initData };
      await sendIx([createIx, initIx], mintAuth);
    });

    async function fundTokens(owner: Signer, amount: bigint): Promise<Address> {
      const ata = await ataFor(owner.address, mint.address);
      const mintTo = {
        programAddress: TOKEN_PROGRAM,
        accounts: [w(mint.address), w(ata), rs(mintAuth)],
        data: new Uint8Array([7, ...u64le(amount)]),
      };
      await sendIx([createAtaIx(mintAuth, owner.address, ata), mintTo], mintAuth);
      return ata;
    }

    async function depositTokenIx(depositor: Signer, depositorAta: Address, v: VaultSetup, amount: bigint) {
      const vaultAta = await ataFor(v.vault, mint.address);
      return {
        programAddress,
        accounts: [
          ws(depositor),
          r(configPDA),
          w(v.vault),
          r(mint.address),
          w(depositorAta),
          w(vaultAta),
          ...feeAccounts(v),
          r(v.tier),
          r(TOKEN_PROGRAM),
          r(ATA_PROGRAM),
          r(SYSTEM_PROGRAM),
        ],
        data: coder.instruction.encode("deposit_token", { amount: new BN(amount.toString()) }),
      };
    }

    async function recoverClosedVaultTokensIx(v: VaultSetup, safeSigner: Signer) {
      const vaultAta = await ataFor(v.vault, mint.address);
      const safeAta = await ataFor(v.safe.address, mint.address);
      const closedMarker = await closedFor(v.vault);
      return {
        programAddress,
        accounts: [
          ws(safeSigner),
          r(configPDA),
          w(v.vault),
          r(closedMarker),
          r(mint.address),
          w(vaultAta),
          w(safeAta),
          r(TOKEN_PROGRAM),
          r(ATA_PROGRAM),
          r(SYSTEM_PROGRAM),
        ],
        data: coder.instruction.encode("recover_closed_vault_tokens", {}),
      };
    }

    it("safe wallet recovers leftover SPL tokens after ordinary close without a rescue fee", async () => {
      const v = await setupVault({ deposit: 0n });
      const ownerAta = await fundTokens(v.owner, 20_000n);
      await sendIx(await depositTokenIx(v.owner, ownerAta, v, 20_000n), v.owner);
      const vaultAta = await ataFor(v.vault, mint.address);
      const safeAta = await ataFor(v.safe.address, mint.address);

      // Deliberately omit the non-empty token account from close_vault's remaining accounts.
      await sendIx(await closeVaultIx(v.owner, v), v.owner);
      expect(fetchAccount<any>("Vault", v.vault).is_active).to.equal(false);
      expect(tokenAmount(vaultAta)).to.equal(20_000n);

      const safeBefore = bal(v.safe.address);
      await sendIx(await recoverClosedVaultTokensIx(v, v.safe), v.safe);
      expect(tokenAmount(vaultAta)).to.equal(0n);
      expect(tokenAmount(safeAta)).to.equal(20_000n);
      expect(bal(v.safe.address)).to.be.lessThan(safeBefore); // Safe wallet only funds ATA rent and transaction fees.
    });

    it("closed-vault token recovery rejects a signer other than the configured safe wallet", async () => {
      const v = await setupVault({ deposit: 0n });
      const ownerAta = await fundTokens(v.owner, 5_000n);
      await sendIx(await depositTokenIx(v.owner, ownerAta, v, 5_000n), v.owner);
      await sendIx(await closeVaultIx(v.owner, v), v.owner);
      const stranger = await funded(1n);
      await expectFailure(await recoverClosedVaultTokensIx(v, stranger), stranger, "Unauthorized");
      expect(tokenAmount(await ataFor(v.vault, mint.address))).to.equal(5_000n);
    });

    it("deposits and withdraws SPL tokens", async () => {
      const v = await setupVault({ deposit: 0n });
      const ownerAta = await fundTokens(v.owner, 1_000_000n);
      await sendIx(await depositTokenIx(v.owner, ownerAta, v, 400_000n), v.owner);
      const vaultAta = await ataFor(v.vault, mint.address);
      expect(tokenAmount(vaultAta)).to.equal(400_000n);

      const safeAta = await ataFor(v.safe.address, mint.address);
      await sendIx(await withdrawTokenIx(v, 100_000n), v.owner);
      expect(tokenAmount(vaultAta)).to.equal(300_000n);
      expect(tokenAmount(safeAta)).to.equal(100_000n);
      expect(tokenAmount(ownerAta)).to.equal(600_000n);
    });

    it("owner_withdraw_token rejects a payout ATA for a random wallet", async () => {
      const v = await setupVault({ deposit: 0n });
      const ownerAta = await fundTokens(v.owner, 10_000n);
      await sendIx(await depositTokenIx(v.owner, ownerAta, v, 10_000n), v.owner);
      const rando = await generateKeyPairSigner();
      const randoAta = await ataFor(rando.address, mint.address);
      const ownerOwnAta = await ataFor(v.owner.address, mint.address);

      await expectFailure(
        await withdrawTokenIx(v, 1_000n, rando.address, randoAta),
        v.owner,
        "InvalidWallet"
      );
      await expectFailure(
        await withdrawTokenIx(v, 1_000n, v.owner.address, ownerOwnAta),
        v.owner,
        "InvalidWallet"
      );
      await expectAnyFailure(await withdrawTokenIx(v, 1_000n, undefined, randoAta), v.owner);
      await expectAnyFailure(await withdrawTokenIx(v, 1_000n, undefined, ownerOwnAta), v.owner);
      expect(tokenAmount(await ataFor(v.vault, mint.address))).to.equal(10_000n);
    });

    it("deposit_token and owner_withdraw_token reject a rogue Config", async () => {
      const v = await setupVault({ deposit: SOL });
      const ownerAta = await fundTokens(v.owner, 10_000n);
      await sendIx(await depositTokenIx(v.owner, ownerAta, v, 5_000n), v.owner);

      const attacker = await funded(5n);
      const rogueCfg = await configFor(attacker.address);
      await sendIx(initConfigIx(attacker, rogueCfg, 0n, 0), attacker);
      const rogueTier = await tierFor(attacker.address, rogueCfg);

      advance(366 * DAY);
      const badDep = await depositTokenIx(v.owner, ownerAta, v, 1_000n);
      badDep.accounts[1] = r(rogueCfg);
      badDep.accounts[6] = w(attacker.address);
      badDep.accounts[7] = w(attacker.address);
      badDep.accounts[8] = r(rogueTier);
      await expectFailure(badDep, v.owner, "Unauthorized");

      const badWd = await withdrawTokenIx(v, 1_000n);
      badWd.accounts[1] = r(rogueCfg);
      badWd.accounts[7] = w(attacker.address);
      badWd.accounts[8] = w(attacker.address);
      badWd.accounts[9] = r(rogueTier);
      await expectFailure(badWd, v.owner, "Unauthorized");
    });

    async function withdrawTokenIx(
      v: VaultSetup,
      amount: bigint,
      safeOverride?: Address,
      safeAtaOverride?: Address
    ) {
      const vaultAta = await ataFor(v.vault, mint.address);
      const safeAta = safeAtaOverride ?? (await ataFor(v.safe.address, mint.address));
      return {
        programAddress,
        accounts: [
          ws(v.owner),
          r(configPDA),
          w(v.vault),
          r(safeOverride ?? v.safe.address),
          r(mint.address),
          w(vaultAta),
          w(safeAta),
          ...feeAccounts(v),
          r(v.tier),
          r(TOKEN_PROGRAM),
          r(ATA_PROGRAM),
          r(SYSTEM_PROGRAM),
        ],
        data: coder.instruction.encode("owner_withdraw_token", { amount: new BN(amount.toString()) }),
      };
    }

    it("sweeps tokens to safe wallet after kill switch (authorized callers only)", async () => {
      const v = await setupVault({ deposit: SOL });
      const ownerAta = await fundTokens(v.owner, 1_000_000n);
      await sendIx(await depositTokenIx(v.owner, ownerAta, v, 1_000_000n), v.owner);
      const vaultAta = await ataFor(v.vault, mint.address);

      const sweepIx = (recipientOwner: Address, recipientAta: Address, treasuryAta: Address, caller: Signer) => ({
        programAddress,
        accounts: [
          rs(caller),
          r(configPDA),
          r(v.vault),
          r(mint.address),
          w(vaultAta),
          r(recipientOwner),
          w(recipientAta),
          w(treasuryAta),
          r(TOKEN_PROGRAM),
          r(ATA_PROGRAM),
        ],
        data: coder.instruction.encode("sweep_tokens", {}),
      });

      const caller = await funded(2n);
      const safeAta = await ataFor(v.safe.address, mint.address);
      const treasuryAta = await ataFor(admin.address, mint.address);
      await sendIx(
        [createAtaIx(caller, v.safe.address, safeAta), createAtaIx(caller, admin.address, treasuryAta)],
        caller
      );

      await expectFailure(sweepIx(v.safe.address, safeAta, treasuryAta, caller), caller, "VaultStillActive");

      await sendIx(
        {
          programAddress,
          accounts: [ws(v.owner), r(configPDA), w(v.vault), w(v.safe.address), w(admin.address)],
          data: coder.instruction.encode("trigger_kill_switch", {}),
        },
        v.owner
      );

      const tBefore = tokenAmount(treasuryAta);
      await sendIx(sweepIx(v.safe.address, safeAta, treasuryAta, v.owner), v.owner);
      expect(tokenAmount(vaultAta)).to.equal(0n);
      expect(tokenAmount(safeAta)).to.equal(995_000n);
      expect(tokenAmount(treasuryAta) - tBefore).to.equal(5_000n);
    });

    it("rejects sweep_tokens from unauthorized third party", async () => {
      const v = await setupVault({ deposit: SOL });
      const ownerAta = await fundTokens(v.owner, 50_000n);
      await sendIx(await depositTokenIx(v.owner, ownerAta, v, 50_000n), v.owner);
      const vaultAta = await ataFor(v.vault, mint.address);
      const sweepIx = (recipientOwner: Address, recipientAta: Address, treasuryAta: Address, caller: Signer) => ({
        programAddress,
        accounts: [
          rs(caller),
          r(configPDA),
          r(v.vault),
          r(mint.address),
          w(vaultAta),
          r(recipientOwner),
          w(recipientAta),
          w(treasuryAta),
          r(TOKEN_PROGRAM),
          r(ATA_PROGRAM),
        ],
        data: coder.instruction.encode("sweep_tokens", {}),
      });

      await sendIx(
        {
          programAddress,
          accounts: [ws(v.owner), r(configPDA), w(v.vault), w(v.safe.address), w(admin.address)],
          data: coder.instruction.encode("trigger_kill_switch", {}),
        },
        v.owner
      );

      const stranger = await funded(2n);
      const safeAta = await ataFor(v.safe.address, mint.address);
      const treasuryAta = await ataFor(admin.address, mint.address);
      await sendIx(
        [createAtaIx(stranger, v.safe.address, safeAta), createAtaIx(stranger, admin.address, treasuryAta)],
        stranger
      );

      await expectFailure(sweepIx(v.safe.address, safeAta, treasuryAta, stranger), stranger, "Unauthorized");
    });

    it("allows safe wallet to call sweep_tokens", async () => {
      const v = await setupVault({ deposit: SOL });
      const ownerAta = await fundTokens(v.owner, 75_000n);
      await sendIx(await depositTokenIx(v.owner, ownerAta, v, 75_000n), v.owner);
      const vaultAta = await ataFor(v.vault, mint.address);
      const sweepIx = (recipientOwner: Address, recipientAta: Address, treasuryAta: Address, caller: Signer) => ({
        programAddress,
        accounts: [
          rs(caller),
          r(configPDA),
          r(v.vault),
          r(mint.address),
          w(vaultAta),
          r(recipientOwner),
          w(recipientAta),
          w(treasuryAta),
          r(TOKEN_PROGRAM),
          r(ATA_PROGRAM),
        ],
        data: coder.instruction.encode("sweep_tokens", {}),
      });

      await sendIx(
        {
          programAddress,
          accounts: [ws(v.owner), r(configPDA), w(v.vault), w(v.safe.address), w(admin.address)],
          data: coder.instruction.encode("trigger_kill_switch", {}),
        },
        v.owner
      );

      const safeAta = await ataFor(v.safe.address, mint.address);
      const treasuryAta = await ataFor(admin.address, mint.address);
      await sendIx(
        [createAtaIx(v.safe, v.safe.address, safeAta), createAtaIx(v.safe, admin.address, treasuryAta)],
        v.safe
      );

      await sendIx(sweepIx(v.safe.address, safeAta, treasuryAta, v.safe), v.safe);
      expect(tokenAmount(vaultAta)).to.equal(0n);
    });

    it("allows admin to call sweep_tokens", async () => {
      const v = await setupVault({ deposit: SOL });
      const ownerAta = await fundTokens(v.owner, 80_000n);
      await sendIx(await depositTokenIx(v.owner, ownerAta, v, 80_000n), v.owner);
      const vaultAta = await ataFor(v.vault, mint.address);
      const sweepIx = (recipientOwner: Address, recipientAta: Address, treasuryAta: Address, caller: Signer) => ({
        programAddress,
        accounts: [
          rs(caller),
          r(configPDA),
          r(v.vault),
          r(mint.address),
          w(vaultAta),
          r(recipientOwner),
          w(recipientAta),
          w(treasuryAta),
          r(TOKEN_PROGRAM),
          r(ATA_PROGRAM),
        ],
        data: coder.instruction.encode("sweep_tokens", {}),
      });

      await sendIx(
        {
          programAddress,
          accounts: [ws(v.owner), r(configPDA), w(v.vault), w(v.safe.address), w(admin.address)],
          data: coder.instruction.encode("trigger_kill_switch", {}),
        },
        v.owner
      );

      const safeAta = await ataFor(v.safe.address, mint.address);
      const treasuryAta = await ataFor(admin.address, mint.address);
      await sendIx(
        [createAtaIx(admin, v.safe.address, safeAta), createAtaIx(admin, admin.address, treasuryAta)],
        admin
      );

      await sendIx(sweepIx(v.safe.address, safeAta, treasuryAta, admin), admin);
      expect(tokenAmount(vaultAta)).to.equal(0n);
    });

    it("allows backup wallet to call sweep_tokens after claim_expired_vault", async () => {
      const v = await setupVault({ deposit: SOL, timeout: DAY });
      const ownerAta = await fundTokens(v.owner, 90_000n);
      await sendIx(await depositTokenIx(v.owner, ownerAta, v, 90_000n), v.owner);
      const vaultAta = await ataFor(v.vault, mint.address);
      const sweepIx = (recipientOwner: Address, recipientAta: Address, treasuryAta: Address, caller: Signer) => ({
        programAddress,
        accounts: [
          rs(caller),
          r(configPDA),
          r(v.vault),
          r(mint.address),
          w(vaultAta),
          r(recipientOwner),
          w(recipientAta),
          w(treasuryAta),
          r(TOKEN_PROGRAM),
          r(ATA_PROGRAM),
        ],
        data: coder.instruction.encode("sweep_tokens", {}),
      });

      advance(DAY + 10);
      const trigger = await funded(1n);
      await sendIx(
        {
          programAddress,
          accounts: [rs(trigger), r(configPDA), w(v.vault), w(v.backup.address), w(admin.address)],
          data: coder.instruction.encode("claim_expired_vault", {}),
        },
        trigger
      );

      const backupAta = await ataFor(v.backup.address, mint.address);
      const treasuryAta = await ataFor(admin.address, mint.address);
      await sendIx(
        [createAtaIx(v.backup, v.backup.address, backupAta), createAtaIx(v.backup, admin.address, treasuryAta)],
        v.backup
      );

      await sendIx(sweepIx(v.backup.address, backupAta, treasuryAta, v.backup), v.backup);
      expect(tokenAmount(vaultAta)).to.equal(0n);
    });

    it("allows permissionless sweep_tokens by third party once vault is expired and claimed", async () => {
      const v = await setupVault({ deposit: SOL, timeout: DAY });
      const ownerAta = await fundTokens(v.owner, 60_000n);
      await sendIx(await depositTokenIx(v.owner, ownerAta, v, 60_000n), v.owner);
      const vaultAta = await ataFor(v.vault, mint.address);
      const sweepIx = (recipientOwner: Address, recipientAta: Address, treasuryAta: Address, caller: Signer) => ({
        programAddress,
        accounts: [
          rs(caller),
          r(configPDA),
          r(v.vault),
          r(mint.address),
          w(vaultAta),
          r(recipientOwner),
          w(recipientAta),
          w(treasuryAta),
          r(TOKEN_PROGRAM),
          r(ATA_PROGRAM),
        ],
        data: coder.instruction.encode("sweep_tokens", {}),
      });

      advance(DAY + 10);
      const trigger = await funded(1n);
      await sendIx(
        {
          programAddress,
          accounts: [rs(trigger), r(configPDA), w(v.vault), w(v.backup.address), w(admin.address)],
          data: coder.instruction.encode("claim_expired_vault", {}),
        },
        trigger
      );

      const stranger = await funded(2n);
      const backupAta = await ataFor(v.backup.address, mint.address);
      const treasuryAta = await ataFor(admin.address, mint.address);
      await sendIx(
        [createAtaIx(stranger, v.backup.address, backupAta), createAtaIx(stranger, admin.address, treasuryAta)],
        stranger
      );

      await sendIx(sweepIx(v.backup.address, backupAta, treasuryAta, stranger), stranger);
      expect(tokenAmount(vaultAta)).to.equal(0n);
    });

    it("rejects sweep_tokens when recipient token account is not canonical ATA", async () => {
      const v = await setupVault({ deposit: SOL, timeout: DAY });
      const ownerAta = await fundTokens(v.owner, 55_000n);
      await sendIx(await depositTokenIx(v.owner, ownerAta, v, 55_000n), v.owner);
      const vaultAta = await ataFor(v.vault, mint.address);
      const sweepIx = (recipientOwner: Address, recipientAta: Address, treasuryAta: Address, caller: Signer) => ({
        programAddress,
        accounts: [
          rs(caller),
          r(configPDA),
          r(v.vault),
          r(mint.address),
          w(vaultAta),
          r(recipientOwner),
          w(recipientAta),
          w(treasuryAta),
          r(TOKEN_PROGRAM),
          r(ATA_PROGRAM),
        ],
        data: coder.instruction.encode("sweep_tokens", {}),
      });

      advance(DAY + 10);
      const trigger = await funded(1n);
      await sendIx(
        {
          programAddress,
          accounts: [rs(trigger), r(configPDA), w(v.vault), w(v.backup.address), w(admin.address)],
          data: coder.instruction.encode("claim_expired_vault", {}),
        },
        trigger
      );

      const stranger = await funded(2n);
      const backupAta = await ataFor(v.backup.address, mint.address);
      const treasuryAta = await ataFor(admin.address, mint.address);
      const nonCanonicalBackupToken = await createNonAtaTokenAccount(stranger, v.backup.address);
      await sendIx(
        [createAtaIx(stranger, v.backup.address, backupAta), createAtaIx(stranger, admin.address, treasuryAta)],
        stranger
      );

      await expectAnyFailure(
        sweepIx(v.backup.address, nonCanonicalBackupToken, treasuryAta, stranger),
        stranger
      );
      await sendIx(sweepIx(v.backup.address, backupAta, treasuryAta, stranger), stranger);
      expect(tokenAmount(vaultAta)).to.equal(0n);
    });

    it("owner_withdraw_token is rejected after kill switch deactivates the vault", async () => {
      const v = await setupVault({ deposit: SOL });
      const ownerAta = await fundTokens(v.owner, 1_000n);
      await sendIx(await depositTokenIx(v.owner, ownerAta, v, 1_000n), v.owner);

      await sendIx(
        {
          programAddress,
          accounts: [ws(v.owner), r(configPDA), w(v.vault), w(v.safe.address), w(admin.address)],
          data: coder.instruction.encode("trigger_kill_switch", {}),
        },
        v.owner
      );

      await expectFailure(await withdrawTokenIx(v, 1_000n), v.owner, "VaultInactive");
    });

    it("owner_withdraw_token remains non-blocking when overdue renewal cannot be paid", async () => {
      const v = await setupVault({ deposit: 0n });
      const ownerAta = await fundTokens(v.owner, 2_000n);
      await sendIx(await depositTokenIx(v.owner, ownerAta, v, 2_000n), v.owner);
      const before = fetchAccount("Vault", v.vault);
      advance(366 * DAY);
      await sendIx(await withdrawTokenIx(v, 1_000n), v.owner);
      const after = fetchAccount("Vault", v.vault);
      expect(after.last_check_in.toNumber()).to.equal(before.last_check_in.toNumber());
      expect(after.paid_until.toNumber()).to.equal(before.paid_until.toNumber());
      expect(tokenAmount(await ataFor(v.safe.address, mint.address))).to.equal(1_000n);
    });

    it("close_vault can close an empty vault ATA but keeps the vault account alive", async () => {
      const v = await setupVault({ deposit: SOL });
      const ownerAta = await fundTokens(v.owner, 1_000n);
      await sendIx(await depositTokenIx(v.owner, ownerAta, v, 1_000n), v.owner);
      const vaultAta = await ataFor(v.vault, mint.address);

      await expectFailure(await closeVaultIx(v.owner, v, [vaultAta]), v.owner, "TokenAccountNotEmpty");

      await sendIx(await withdrawTokenIx(v, 1_000n), v.owner);
      expect(tokenAmount(vaultAta)).to.equal(0n);
      expect(tokenAmount(await ataFor(v.safe.address, mint.address))).to.equal(1_000n);

      const ataRent = bal(vaultAta);
      const vaultBal = bal(v.vault);
      const oBefore = bal(v.owner.address);
      const sBefore = bal(v.safe.address);
      await sendIx(await closeVaultIx(v.owner, v, [vaultAta]), v.owner);
      expect(isClosed(vaultAta)).to.equal(true);
      expect(isClosed(v.vault)).to.equal(false);
      expect(bal(v.vault)).to.equal(vaultRent());
      expect(bal(v.safe.address) - sBefore).to.equal(vaultBal - vaultRent() + ataRent);
      expect(oBefore - bal(v.owner.address)).to.equal(5000n + markerRent());
    });
  });

  describe("close_vault", () => {
    it("owner closes vault and safe wallet receives 100% of spendable SOL with zero fee", async () => {
      const v = await setupVault({ deposit: 3n * SOL });
      const vaultBal = bal(v.vault);
      const oBefore = bal(v.owner.address);
      const sBefore = bal(v.safe.address);
      const tBefore = bal(admin.address);
      await sendIx(await closeVaultIx(v.owner, v), v.owner);
      expect(bal(v.safe.address) - sBefore).to.equal(vaultBal - vaultRent());
      expect(oBefore - bal(v.owner.address)).to.equal(5000n + markerRent());
      expect(bal(admin.address)).to.equal(tBefore);
      expect(isClosed(v.vault)).to.equal(false);
      expect(bal(v.vault)).to.equal(vaultRent());
      expect(fetchAccount<any>("Vault", v.vault).is_active).to.equal(false);
    });

    it("close_vault remains non-blocking when overdue renewal cannot be paid", async () => {
      const v = await setupVault({ deposit: 0n });
      const before = fetchAccount("Vault", v.vault);
      advance(366 * DAY);
      await sendIx(await closeVaultIx(v.owner, v), v.owner);
      const after = fetchAccount<any>("Vault", v.vault);
      expect(after.is_active).to.equal(false);
      expect(after.last_check_in.toNumber()).to.equal(before.last_check_in.toNumber());
      expect(after.paid_until.toNumber()).to.equal(before.paid_until.toNumber());
    });

    it("rejects close_vault with the owner wallet as safe_wallet", async () => {
      const v = await setupVault({ deposit: SOL });
      await expectFailure(await closeVaultIx(v.owner, v, [], v.owner.address), v.owner, "InvalidWallet");
    });

    it("rejects close_vault with a third-party safe_wallet", async () => {
      const v = await setupVault({ deposit: SOL });
      const attacker = await generateKeyPairSigner();
      await expectFailure(await closeVaultIx(v.owner, v, [], attacker.address), v.owner, "InvalidWallet");
    });

    it("rejects close_vault by non-owner", async () => {
      const v = await setupVault({ deposit: SOL });
      const stranger = await funded(1n);
      await expectFailure(await closeVaultIx(stranger, v), stranger, "Unauthorized");
    });

    it("closes a swept vault and leaves rent in the vault account", async () => {
      const v = await setupVault({ deposit: SOL });
      await sendIx(killSwitchIx(v.owner, v), v.owner);
      const rent = vaultRent();
      expect(bal(v.vault)).to.equal(rent);
      const sBefore = bal(v.safe.address);
      await sendIx(await closeVaultIx(v.owner, v), v.owner);
      expect(bal(v.safe.address) - sBefore).to.equal(0n);
      expect(isClosed(v.vault)).to.equal(false);
      expect(bal(v.vault)).to.equal(rent);
    });

    it("writes a tombstone marker on close", async () => {
      const v = await setupVault({ deposit: SOL });
      await sendIx(await closeVaultIx(v.owner, v), v.owner);
      const marker = fetchAccount("ClosedVault", await closedFor(v.vault));
      expect(toAddressString(marker.vault)).to.equal(v.vault);
      expect(marker.closed_at.toNumber()).to.equal(now());
    });

    it("rejects create_vault reusing a closed vault id even after tombstone dusting", async () => {
      const v = await setupVault({ deposit: SOL });
      await sendIx(await closeVaultIx(v.owner, v), v.owner);
      svm.airdrop(await closedFor(v.vault), lamports(1n));
      expect(isClosed(v.vault)).to.equal(false);
      await expectFailure(
        await createVaultIx(v.owner, v.vault, v.id, v.backup.address, v.safe.address, null, DAY, 0n),
        v.owner,
        "VaultIdRetired"
      );
    });

    it("owner_withdraw_token still works after close_vault", async () => {
      const v = await setupVault({ deposit: SOL });
      const ownerAta = await fundTokens(v.owner, 1_000n);
      await sendIx(await depositTokenIx(v.owner, ownerAta, v, 1_000n), v.owner);
      const vaultAta = await ataFor(v.vault, mint.address);
      await sendIx(await closeVaultIx(v.owner, v), v.owner);

      expect(fetchAccount<any>("Vault", v.vault).is_active).to.equal(false);
      expect(tokenAmount(vaultAta)).to.equal(1_000n);

      await sendIx(await withdrawTokenIx(v, 1_000n), v.owner);
      expect(tokenAmount(vaultAta)).to.equal(0n);
      expect(tokenAmount(await ataFor(v.safe.address, mint.address))).to.equal(1_000n);
    });

    it("rejects create_vault with a wrong closed_marker PDA", async () => {
      const owner = await funded();
      const b = await generateKeyPairSigner();
      const s = await generateKeyPairSigner();
      const vault = await vaultFor(owner.address, 8881);
      const ix = await createVaultIx(owner, vault, 8881, b.address, s.address, null, DAY, 0n);
      ix.accounts[7] = r(await closedFor(await vaultFor(owner.address, 8882)));
      await expectFailure(ix, owner, "ConstraintSeeds");
    });
  });

  describe("update_timeout", () => {
    const updIx = (signer: Signer, v: VaultSetup, t: number) => ({
      programAddress,
      accounts: [ws(signer), r(configPDA), w(v.vault), ...feeAccounts(v), r(v.tier), r(SYSTEM_PROGRAM)],
      data: coder.instruction.encode("update_timeout", { new_timeout_seconds: new BN(t) }),
    });

    it("owner updates timeout and resets last_check_in without moving lamports", async () => {
      const v = await setupVault({ deposit: SOL, timeout: 7 * DAY });
      advance(3 * DAY);
      const vBal = bal(v.vault);
      const tBal = bal(admin.address);
      const before = fetchAccount("Vault", v.vault);
      await sendIx(updIx(v.owner, v, 2 * DAY), v.owner);
      const after = fetchAccount("Vault", v.vault);
      expect(after.timeout_seconds.toNumber()).to.equal(2 * DAY);
      expect(after.last_check_in.toNumber()).to.equal(now());
      expect(after.paid_until.toNumber()).to.equal(before.paid_until.toNumber());
      expect(bal(v.vault)).to.equal(vBal);
      expect(bal(admin.address)).to.equal(tBal);
    });

    it("overdue update_timeout tops up renewal from owner when vault SOL is insufficient", async () => {
      const v = await setupVault({ deposit: 0n, timeout: 7 * DAY });
      advance(366 * DAY);
      const ownerBefore = bal(v.owner.address);
      const tBefore = bal(admin.address);
      await sendIx(updIx(v.owner, v, 2 * DAY), v.owner);
      const after = fetchAccount("Vault", v.vault);
      expect(after.last_check_in.toNumber()).to.equal(now());
      expect(after.paid_until.toNumber()).to.be.greaterThan(now());
      expect(ownerBefore - bal(v.owner.address)).to.equal(ANNUAL_FEE + 5000n);
      expect(bal(admin.address) - tBefore).to.equal(ANNUAL_FEE);
    });

    it("shortened timeout does not cause instant expiry", async () => {
      const v = await setupVault({ deposit: SOL, timeout: 30 * DAY });
      advance(10 * DAY);
      await sendIx(updIx(v.owner, v, DAY), v.owner);
      const caller = await funded(1n);
      await expectFailure(
        {
          programAddress,
          accounts: [rs(caller), r(configPDA), w(v.vault), w(v.backup.address), w(admin.address)],
          data: coder.instruction.encode("claim_expired_vault", {}),
        },
        caller,
        "VaultNotExpired"
      );
    });

    it("rejects out-of-range timeouts", async () => {
      const v = await setupVault({ deposit: 0n });
      await expectFailure(updIx(v.owner, v, 59), v.owner, "InvalidTimeout");
      await expectFailure(updIx(v.owner, v, 3651 * DAY), v.owner, "InvalidTimeout");
    });

    it("rejects non-owner", async () => {
      const v = await setupVault({ deposit: 0n });
      const stranger = await funded(1n);
      await expectFailure(updIx(stranger, v, DAY), stranger, "Unauthorized");
    });

    it("rejects inactive vault", async () => {
      const v = await setupVault({ deposit: SOL });
      await sendIx(
        {
          programAddress,
          accounts: [ws(v.owner), r(configPDA), w(v.vault), w(v.safe.address), w(admin.address)],
          data: coder.instruction.encode("trigger_kill_switch", {}),
        },
        v.owner
      );
      await expectFailure(updIx(v.owner, v, DAY), v.owner, "VaultInactive");
    });

    it("rejects overdue update_timeout when neither vault nor owner can cover renewal", async () => {
      const v = await setupVault({ deposit: 0n, timeout: DAY });
      const drain = await funded(1n);
      const ownerBalance = bal(v.owner.address);
      const ownerFeeBuffer = 5000n + markerRent();
      const drainAmount = ownerBalance - ownerFeeBuffer;
      if (drainAmount > 0n) {
        await sendIx(transferLamportsIx(v.owner, drain.address, drainAmount), v.owner);
      }

      const before = fetchAccount("Vault", v.vault);
      advance(366 * DAY);
      await expectFailure(updIx(v.owner, v, 2 * DAY), v.owner, "InsufficientVaultBalance");
      const after = fetchAccount("Vault", v.vault);
      expect(after.timeout_seconds.toNumber()).to.equal(before.timeout_seconds.toNumber());
      expect(after.last_check_in.toNumber()).to.equal(before.last_check_in.toNumber());
      expect(after.paid_until.toNumber()).to.equal(before.paid_until.toNumber());
    });
  });

  describe("fee grandfathering and fee cap", () => {
    const updateFeeIx = (cfg: Address, signer: Signer, fee: bigint) => ({
      programAddress,
      accounts: [w(cfg), rs(signer)],
      data: coder.instruction.encode("update_config", {
        new_treasury: null,
        annual_fee_lamports: new BN(fee.toString()),
        partner_bps: null,
        new_admin: null,
        rescue_fee_bps: null,
      }),
    });

    const checkInIx = (v: VaultSetup) => ({
      programAddress,
      accounts: [ws(v.owner), r(configPDA), w(v.vault), ...feeAccounts(v), r(v.tier), r(SYSTEM_PROGRAM)],
      data: coder.instruction.encode("check_in", {}),
    });

    it("stores locked_annual_fee equal to the creation fee", async () => {
      const v = await setupVault({ deposit: SOL });
      const vault = fetchAccount("Vault", v.vault);
      expect(vault.locked_annual_fee.toString()).to.equal(ANNUAL_FEE.toString());
      expect((svm.getAccount(v.vault) as any).data.length).to.equal(8 + 246);
    });

    it("locks annual fee and rescue fee per vault across config changes", async () => {
      const a = await setupVault({ deposit: 2n * SOL });
      const va = fetchAccount("Vault", a.vault);
      const cfg0 = fetchAccount("Config", configPDA);
      expect(va.locked_annual_fee.toString()).to.equal("150000000");
      expect(Number(va.locked_rescue_fee_bps)).to.equal(Number(cfg0.rescue_fee_bps));
      expect(Number(va.locked_rescue_fee_bps)).to.equal(50);

      await sendIx(updateFeesIx(admin, 300_000_000n, 200), admin);
      try {
        advance(366 * DAY);
        const vBefore = bal(a.vault);
        await sendIx(checkInIx(a), a.owner);
        expect(vBefore - bal(a.vault)).to.equal(ANNUAL_FEE);

        const spendable = bal(a.vault) - vaultRent();
        const fee = (spendable * 50n) / 10000n;
        const tBefore = bal(admin.address);
        await sendIx(killSwitchIx(a.owner, a), a.owner);
        expect(bal(admin.address) - tBefore).to.equal(fee);

        const b = await setupVault({ deposit: SOL });
        const vb = fetchAccount("Vault", b.vault);
        expect(vb.locked_annual_fee.toString()).to.equal("300000000");
        expect(Number(vb.locked_rescue_fee_bps)).to.equal(200);
      } finally {
        await sendIx(updateFeesIx(admin, ANNUAL_FEE, 50), admin);
      }
      const cfg = fetchAccount("Config", configPDA);
      expect(cfg.annual_fee_lamports.toString()).to.equal(ANNUAL_FEE.toString());
      expect(Number(cfg.rescue_fee_bps)).to.equal(50);
    });

    it("grandfathers existing vaults at their locked fee after a fee increase", async () => {
      const a = await setupVault({ deposit: 2n * SOL });
      const newFee = 300_000_000n;
      await sendIx(updateFeeIx(configPDA, admin, newFee), admin);
      try {
        advance(366 * DAY);
        const vBefore = bal(a.vault);
        const tBefore = bal(admin.address);
        await sendIx(checkInIx(a), a.owner);
        expect(vBefore - bal(a.vault)).to.equal(ANNUAL_FEE);
        expect(bal(admin.address) - tBefore).to.equal(ANNUAL_FEE);

        const tBefore2 = bal(admin.address);
        const b = await setupVault({ deposit: SOL });
        expect(bal(admin.address) - tBefore2).to.equal(newFee);
        const vb = fetchAccount("Vault", b.vault);
        expect(vb.locked_annual_fee.toString()).to.equal(newFee.toString());
      } finally {
        await sendIx(updateFeeIx(configPDA, admin, ANNUAL_FEE), admin);
      }
      const cfg = fetchAccount("Config", configPDA);
      expect(cfg.annual_fee_lamports.toString()).to.equal(ANNUAL_FEE.toString());
    });

    it("enforces the 1 SOL annual fee cap in update_config", async () => {
      const a = await funded(5n);
      const cfg = await configFor(a.address);
      await sendIx(initConfigIx(a, cfg, ANNUAL_FEE, 2000), a);
      await expectFailure(updateFeeIx(cfg, a, 1_000_000_001n), a, "FeeTooHigh");
      await sendIx(updateFeeIx(cfg, a, 1_000_000_000n), a);
      expect(fetchAccount("Config", cfg).annual_fee_lamports.toString()).to.equal("1000000000");
      await sendIx(updateFeeIx(cfg, a, ANNUAL_FEE), a);
      expect(fetchAccount("Config", cfg).annual_fee_lamports.toString()).to.equal(ANNUAL_FEE.toString());
    });

    it("enforces the 1 SOL annual fee cap in initialize_config", async () => {
      const a = await funded(5n);
      const cfg = await configFor(a.address);
      await expectFailure(initConfigIx(a, cfg, 1_000_000_001n, 2000), a, "FeeTooHigh");
    });
  });
});
