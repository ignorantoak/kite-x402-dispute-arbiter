import assert from "assert";
import { X402DisputeArbiter } from "../src/core/engine";
import { X402PaymentHandler } from "../src/x402/client";
import { X402PaymentRequirement } from "../src/types";

/**
 * End-to-end smoke tests for the kite-x402-dispute-arbiter package.
 *
 * Covers:
 * 1. Pending operation creation via {@link X402DisputeArbiter.processOperation}.
 * 2. x402 receipt generation and verification, including expired and
 *    exact-boundary expiry requirements.
 * 3. Verified operation processing when a valid receipt is supplied.
 */
function runTests() {
  console.log("Running test suite for kite-x402-dispute-arbiter...");

  // Shared arbiter configuration used across the test suite.
  const config = {
    agentId: "test-agent-001",
    accountAddress: "0x1111111111111111111111111111111111111111",
    rpcEndpoint: "https://rpc-testnet.gokite.ai",
    settlementThreshold: 1000000n,
    timeoutMs: 5000,
  };

  const engine = new X402DisputeArbiter(config, "mock-private-key-12345");
  engine.initialize();

  // Test 1: Operation processing without a receipt should create a PENDING record.
  const op = engine.processOperation({ action: "test_inference", query: "kite-protocol" });
  assert.strictEqual(op.status, "PENDING");
  assert.ok(op.id.startsWith("op_"));

  // Test 2: x402 receipt generation & verification.
  // A freshly generated receipt for an unexpired requirement must verify.
  const handler = new X402PaymentHandler("test-key", config.accountAddress);
  const requirement: X402PaymentRequirement = {
    scheme: "x402",
    network: "kite-testnet",
    chainId: 2368,
    payee: "0x2222222222222222222222222222222222222222",
    amount: 500000n,
    tokenAddress: "0x0000000000000000000000000000000000000000",
    nonce: "nonce-9988",
    expiry: Date.now() + 60000,
  };

  const receipt = handler.generateReceipt(requirement);
  assert.strictEqual(receipt.payer, config.accountAddress);
  assert.ok(handler.verifyReceipt(receipt, requirement));

  // Test 2b: Receipts for expired payment requirements must be rejected.
  // Expiry is set in the past so the boundary check is deterministic.
  const expiredRequirement: X402PaymentRequirement = {
    ...requirement,
    nonce: "nonce-expired-0001",
    expiry: Date.now() - 1000,
  };
  const expiredReceipt = handler.generateReceipt(expiredRequirement);
  assert.strictEqual(handler.verifyReceipt(expiredReceipt, expiredRequirement), false);

  // Test 2c: A requirement expiring exactly at the current timestamp is at the
  // expiry boundary and must also be rejected, not treated as still valid.
  const boundaryRequirement: X402PaymentRequirement = {
    ...requirement,
    nonce: "nonce-boundary-0001",
    expiry: Date.now(),
  };
  const boundaryReceipt = handler.generateReceipt(boundaryRequirement);
  assert.strictEqual(handler.verifyReceipt(boundaryReceipt, boundaryRequirement), false);

  // Test 2d: A receipt is bound to the requirement it was generated for. Verifying
  // it against a different requirement (mismatched nonce/payee) must fail so a
  // receipt cannot be replayed across distinct payment requirements.
  const mismatchedRequirement: X402PaymentRequirement = {
    ...requirement,
    payee: "0x3333333333333333333333333333333333333333",
    nonce: "nonce-mismatch-0001",
  };
  assert.strictEqual(handler.verifyReceipt(receipt, mismatchedRequirement), false);

  // Test 2e: A receipt is also bound to the payment amount. Verifying a receipt
  // generated for 500000n against a requirement demanding more must fail, so an
  // underpaid receipt cannot be replayed against a higher-value requirement.
  const amountMismatchRequirement: X402PaymentRequirement = {
    ...requirement,
    amount: requirement.amount * 2n,
  };
  assert.strictEqual(handler.verifyReceipt(receipt, amountMismatchRequirement), false);

  // Test 3: Verified operation processing.
  // Supplying a valid receipt should transition the operation to VERIFIED.
  const verifiedOp = engine.processOperation({ action: "paid_execution" }, receipt);
  assert.strictEqual(verifiedOp.status, "VERIFIED");

  // Aggregate stats should reflect both processed operations and the single
  // verified one.
  const stats = engine.getStats();
  assert.strictEqual(stats.totalRecords, 2);
  assert.strictEqual(stats.verifiedCount, 1);

  console.log("✅ All kite-x402-dispute-arbiter test assertions passed successfully!");
}

runTests();
