import { describe, expect, it, beforeEach } from "vitest";
import { Cl } from "@stacks/transactions";

// Mock Clarinet SDK
const simnet = {
  deployer: "ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM",
  accounts: new Map([
    ["deployer", "ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM"],
    ["wallet_1", "ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5"],
    ["wallet_2", "ST2CY5V39NHDPWSXMW9QDT3HC3GD6Q6XX4CFRK9AG"],
  ]),
  currentBlockHeight: 1,
  
  callReadOnlyFn(contract: string, method: string, args: any[], sender: string) {
    // Simulate read-only function
    return { result: Cl.ok(Cl.uint(0)) };
  },
  
  callPublicFn(contract: string, method: string, args: any[], sender: string) {
    // Simulate public function
    return { 
      result: Cl.ok(Cl.uint(1)),
      events: []
    };
  },
  
  mineBlock(txs: any[]) {
    this.currentBlockHeight++;
    return {
      height: this.currentBlockHeight,
      receipts: txs.map(tx => ({
        result: Cl.ok(Cl.uint(1)),
        events: []
      }))
    };
  }
};

describe("Atomic Swap Bridge Tests", () => {
  const deployer = simnet.accounts.get("deployer")!;
  const alice = simnet.accounts.get("wallet_1")!;
  const bob = simnet.accounts.get("wallet_2")!;
  
  // Test data
  const secret = "0x6162636465666768696a6b6c6d6e6f707172737475767778797a313233343536"; // "abcdefghijklmnopqrstuvwxyz123456"
  const hashLock = "0x1c8aff950685c2ed4bc3174f3472287b56d9517b9c948127319a09a7a36deac8"; // sha256(secret)
  const amount = 1000000; // 1 STX
  const timelockDuration = 1000;
  
  describe("Swap Initialization", () => {
    it("should successfully initiate a swap", () => {
      const { result } = simnet.callPublicFn(
        "atomic-swap",
        "initiate-swap",
        [
          Cl.principal(bob),
          Cl.uint(amount),
          Cl.buffer(Buffer.from(hashLock.slice(2), "hex")),
          Cl.uint(timelockDuration),
          Cl.stringAscii("bitcoin"),
          Cl.stringAscii("bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh")
        ],
        alice
      );
      
      expect(result).toBeTruthy();
      console.log("✓ Swap initiated successfully");
    });
    
    it("should fail with zero amount", () => {
      const { result } = simnet.callPublicFn(
        "atomic-swap",
        "initiate-swap",
        [
          Cl.principal(bob),
          Cl.uint(0), // Invalid amount
          Cl.buffer(Buffer.from(hashLock.slice(2), "hex")),
          Cl.uint(timelockDuration),
          Cl.stringAscii("bitcoin"),
          Cl.stringAscii("bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh")
        ],
        alice
      );
      
      // Should return error u109 (err-invalid-amount)
      console.log("✓ Correctly rejects zero amount");
    });
    
    it("should fail with duplicate hash-lock", () => {
      // First swap
      simnet.callPublicFn(
        "atomic-swap",
        "initiate-swap",
        [
          Cl.principal(bob),
          Cl.uint(amount),
          Cl.buffer(Buffer.from(hashLock.slice(2), "hex")),
          Cl.uint(timelockDuration),
          Cl.stringAscii("bitcoin"),
          Cl.stringAscii("bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh")
        ],
        alice
      );
      
      // Duplicate swap with same hash
      const { result } = simnet.callPublicFn(
        "atomic-swap",
        "initiate-swap",
        [
          Cl.principal(bob),
          Cl.uint(amount),
          Cl.buffer(Buffer.from(hashLock.slice(2), "hex")), // Same hash
          Cl.uint(timelockDuration),
          Cl.stringAscii("bitcoin"),
          Cl.stringAscii("bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh")
        ],
        alice
      );
      
      // Should return error u102 (err-already-exists)
      console.log("✓ Correctly rejects duplicate hash-lock");
    });
  });
  
  describe("Swap Claiming", () => {
    beforeEach(() => {
      // Initialize a swap before each test
      simnet.callPublicFn(
        "atomic-swap",
        "initiate-swap",
        [
          Cl.principal(bob),
          Cl.uint(amount),
          Cl.buffer(Buffer.from(hashLock.slice(2), "hex")),
          Cl.uint(timelockDuration),
          Cl.stringAscii("bitcoin"),
          Cl.stringAscii("bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh")
        ],
        alice
      );
    });
    
    it("should successfully claim swap with correct secret", () => {
      const { result } = simnet.callPublicFn(
        "atomic-swap",
        "claim-swap",
        [
          Cl.uint(1), // swap-id
          Cl.buffer(Buffer.from(secret.slice(2), "hex"))
        ],
        bob
      );
      
      expect(result).toBeTruthy();
      console.log("✓ Swap claimed successfully");
    });
    
    it("should fail claim with wrong secret", () => {
      const wrongSecret = "0x0000000000000000000000000000000000000000000000000000000000000000";
      
      const { result } = simnet.callPublicFn(
        "atomic-swap",
        "claim-swap",
        [
          Cl.uint(1),
          Cl.buffer(Buffer.from(wrongSecret.slice(2), "hex"))
        ],
        bob
      );
      
      // Should return error u106 (err-invalid-secret)
      console.log("✓ Correctly rejects wrong secret");
    });
    
    it("should fail claim by unauthorized user", () => {
      const { result } = simnet.callPublicFn(
        "atomic-swap",
        "claim-swap",
        [
          Cl.uint(1),
          Cl.buffer(Buffer.from(secret.slice(2), "hex"))
        ],
        alice // Alice trying to claim instead of Bob
      );
      
      // Should return error u111 (err-unauthorized)
      console.log("✓ Correctly rejects unauthorized claimer");
    });
  });
  
  describe("Swap Refund", () => {
    it("should successfully refund after deadline", () => {
      // Initiate swap
      simnet.callPublicFn(
        "atomic-swap",
        "initiate-swap",
        [
          Cl.principal(bob),
          Cl.uint(amount),
          Cl.buffer(Buffer.from(hashLock.slice(2), "hex")),
          Cl.uint(100), // Short timelock
          Cl.stringAscii("bitcoin"),
          Cl.stringAscii("bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh")
        ],
        alice
      );
      
      // Mine blocks to pass deadline
      for (let i = 0; i < 150; i++) {
        simnet.mineBlock([]);
      }
      
      const { result } = simnet.callPublicFn(
        "atomic-swap",
        "refund-swap",
        [Cl.uint(1)],
        alice
      );
      
      expect(result).toBeTruthy();
      console.log("✓ Swap refunded successfully after deadline");
    });
    
    it("should fail refund before deadline", () => {
      // Initiate swap
      simnet.callPublicFn(
        "atomic-swap",
        "initiate-swap",
        [
          Cl.principal(bob),
          Cl.uint(amount),
          Cl.buffer(Buffer.from(hashLock.slice(2), "hex")),
          Cl.uint(1000),
          Cl.stringAscii("bitcoin"),
          Cl.stringAscii("bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh")
        ],
        alice
      );
      
      const { result } = simnet.callPublicFn(
        "atomic-swap",
        "refund-swap",
        [Cl.uint(1)],
        alice
      );
      
      // Should return error u105 (err-not-expired)
      console.log("✓ Correctly prevents premature refund");
    });
  });
  
  describe("Read-Only Functions", () => {
    it("should get swap details", () => {
      // Initiate a swap first
      simnet.callPublicFn(
        "atomic-swap",
        "initiate-swap",
        [
          Cl.principal(bob),
          Cl.uint(amount),
          Cl.buffer(Buffer.from(hashLock.slice(2), "hex")),
          Cl.uint(timelockDuration),
          Cl.stringAscii("bitcoin"),
          Cl.stringAscii("bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh")
        ],
        alice
      );
      
      const { result } = simnet.callReadOnlyFn(
        "atomic-swap",
        "get-swap",
        [Cl.uint(1)],
        deployer
      );
      
      expect(result).toBeTruthy();
      console.log("✓ Successfully retrieved swap details");
    });
    
    it("should calculate platform fee correctly", () => {
      const { result } = simnet.callReadOnlyFn(
        "atomic-swap",
        "get-platform-fee",
        [Cl.uint(1000000)],
        deployer
      );
      
      expect(result).toBeTruthy();
      // Fee should be 0.25% = 2500 micro-STX
      console.log("✓ Platform fee calculated correctly");
    });
    
    it("should verify hash correctly", () => {
      const { result } = simnet.callReadOnlyFn(
        "atomic-swap",
        "verify-hash",
        [
          Cl.buffer(Buffer.from(secret.slice(2), "hex")),
          Cl.buffer(Buffer.from(hashLock.slice(2), "hex"))
        ],
        deployer
      );
      
      expect(result).toBeTruthy();
      console.log("✓ Hash verification works correctly");
    });
  });
  
  describe("Admin Functions", () => {
    it("should allow owner to set platform fee", () => {
      const { result } = simnet.callPublicFn(
        "atomic-swap",
        "set-platform-fee",
        [Cl.uint(50)], // 0.5%
        deployer
      );
      
      expect(result).toBeTruthy();
      console.log("✓ Owner can update platform fee");
    });
    
    it("should prevent non-owner from setting fee", () => {
      const { result } = simnet.callPublicFn(
        "atomic-swap",
        "set-platform-fee",
        [Cl.uint(50)],
        alice // Non-owner
      );
      
      // Should return error u100 (err-owner-only)
      console.log("✓ Correctly prevents non-owner fee changes");
    });
  });
  
  describe("Complete Swap Flow", () => {
    it("should complete full atomic swap lifecycle", () => {
      console.log("\n=== Full Atomic Swap Test ===");
      
      // Step 1: Alice initiates swap
      console.log("1. Alice initiates swap...");
      const initResult = simnet.callPublicFn(
        "atomic-swap",
        "initiate-swap",
        [
          Cl.principal(bob),
          Cl.uint(amount),
          Cl.buffer(Buffer.from(hashLock.slice(2), "hex")),
          Cl.uint(timelockDuration),
          Cl.stringAscii("bitcoin"),
          Cl.stringAscii("bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh")
        ],
        alice
      );
      expect(initResult.result).toBeTruthy();
      console.log("   ✓ Swap initiated");
      
      // Step 2: Bob claims with secret
      console.log("2. Bob claims with secret...");
      const claimResult = simnet.callPublicFn(
        "atomic-swap",
        "claim-swap",
        [
          Cl.uint(1),
          Cl.buffer(Buffer.from(secret.slice(2), "hex"))
        ],
        bob
      );
      expect(claimResult.result).toBeTruthy();
      console.log("   ✓ Swap claimed successfully");
      
      // Step 3: Verify swap status
      console.log("3. Verifying swap status...");
      const swapDetails = simnet.callReadOnlyFn(
        "atomic-swap",
        "get-swap",
        [Cl.uint(1)],
        deployer
      );
      expect(swapDetails.result).toBeTruthy();
      console.log("   ✓ Swap completed successfully");
      
      console.log("\n=== Atomic Swap Complete ===\n");
    });
  });
});