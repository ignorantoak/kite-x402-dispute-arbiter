import crypto from "crypto";
import { AgentConfig, ExecutionRecord, X402Receipt } from "../types";
import { X402PaymentHandler } from "../x402/client";

/**
 * X402DisputeArbiter
 * Decentralized Micro-Arbitration & Fraud Proof Settlement Court for x402
 *
 * Responsibilities:
 * - Wraps an {@link X402PaymentHandler} bound to the agent's signing key and
 *   account address so payments/receipts can be verified against the Kite
 *   Network (chainId 2368).
 * - Tracks every processed operation in an in-memory map keyed by a generated
 *   operation id, alongside a SHA-256 digest of the canonical payload.
 * - Marks an operation as `VERIFIED` when a receipt is supplied, otherwise
 *   leaves it `PENDING` so it can be settled later.
 *
 * Records are process-local and are not persisted; callers that need durable
 * history should export them before the arbiter instance is discarded.
 */
export class X402DisputeArbiter {
  private readonly config: AgentConfig;
  private readonly records: Map<string, ExecutionRecord> = new Map();
  private readonly paymentHandler: X402PaymentHandler;

  /**
   * @param config Agent configuration (agent id, account address, network settings).
   * @param privateKey Hex-encoded private key used by the payment handler to
   *   sign and verify x402 receipts. Never logged or stored on the record.
   */
  constructor(config: AgentConfig, privateKey: string) {
    this.config = config;
    this.paymentHandler = new X402PaymentHandler(privateKey, config.accountAddress);
  }

  /**
   * Logs a one-line readiness banner for the configured agent. Call once after
   * construction to confirm the arbiter is bound to the expected Kite Network
   * deployment.
   */
  public initialize(): void {
    console.log(`[X402DisputeArbiter] Initialized for agent ${this.config.agentId} on Kite Network (chainId: 2368)`);
  }

  /**
   * Registers an operation payload and, optionally, its x402 receipt.
   *
   * The payload is serialized with `JSON.stringify` and hashed with SHA-256 to
   * produce a stable `payloadDigest` that can be used as fraud-proof evidence.
   * A fresh `op_<hex>` identifier is generated for each call.
   *
   * @param payload Arbitrary JSON-serializable operation payload to record.
   * @param receipt Optional x402 receipt. When present the record is created
   *   with status `VERIFIED`; otherwise it starts as `PENDING`.
   * @returns The newly created {@link ExecutionRecord}, already stored in the
   *   arbiter's in-memory map.
   * @throws {TypeError} If `payload` is not a non-null object or `receipt` is
   *   supplied with an invalid shape.
   */
  public processOperation(payload: Record<string, unknown>, receipt?: X402Receipt): ExecutionRecord {
    if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
      throw new TypeError("processOperation: payload must be a non-null plain object");
    }

    if (receipt !== undefined && receipt !== null) {
      if (typeof receipt !== "object" || Array.isArray(receipt)) {
        throw new TypeError("processOperation: receipt must be an object when provided");
      }
    }

    const id = `op_${crypto.randomBytes(8).toString("hex")}`;
    const payloadStr = JSON.stringify(payload);
    if (typeof payloadStr !== "string") {
      throw new TypeError("processOperation: payload is not JSON-serializable");
    }
    const digest = crypto.createHash("sha256").update(payloadStr).digest("hex");

    const record: ExecutionRecord = {
      id,
      status: receipt ? "VERIFIED" : "PENDING",
      timestamp: Date.now(),
      payloadDigest: digest,
      receipt,
    };

    this.records.set(id, record);
    return record;
  }

  /**
   * Looks up a previously processed operation by its generated id.
   *
   * @param id Operation identifier returned by {@link processOperation}.
   * @returns The matching record, or `undefined` if the id is unknown.
   */
  public getRecord(id: string): ExecutionRecord | undefined {
    return this.records.get(id);
  }

  /**
   * Returns aggregate counters over all records currently held in memory.
   *
   * @returns `totalRecords` (all stored operations) and `verifiedCount`
   *   (operations whose status is `VERIFIED`).
   */
  public getStats(): { totalRecords: number; verifiedCount: number } {
    let verified = 0;
    for (const rec of this.records.values()) {
      if (rec.status === "VERIFIED") verified++;
    }
    return { totalRecords: this.records.size, verifiedCount: verified };
  }
}
