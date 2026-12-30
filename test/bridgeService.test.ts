import { describe, it, expect, vi } from "vitest";
import { Interface } from "ethers";
import {
  BridgeService,
  POWPEG_BRIDGE_ADDRESS,
} from "../src/services/BridgeService.js";
import type { ReadOnlyRpcProvider } from "../src/utils/rpcProvider.js";

const BRIDGE_IFACE = new Interface([
  "function getFederationAddress() view returns (string)",
  "function getMinimumLockTxValue() view returns (int256)",
  "function getLockingCap() view returns (int256)",
  "function getBtcBlockchainBestChainHeight() view returns (int256)",
  "function getFeePerKb() view returns (int256)",
  "function getEstimatedFeesForNextPegOutEvent() view returns (uint256)",
  "function getQueuedPegoutsCount() view returns (uint256)",
]);

function createMockBridgeProvider(): ReadOnlyRpcProvider {
  const responses: Record<string, string> = {
    [BRIDGE_IFACE.encodeFunctionData("getFederationAddress", [])]:
      BRIDGE_IFACE.encodeFunctionResult("getFederationAddress", ["3MockFedAddress12345"]),
    [BRIDGE_IFACE.encodeFunctionData("getMinimumLockTxValue", [])]:
      BRIDGE_IFACE.encodeFunctionResult("getMinimumLockTxValue", [500_000n]),
    [BRIDGE_IFACE.encodeFunctionData("getLockingCap", [])]:
      BRIDGE_IFACE.encodeFunctionResult("getLockingCap", [400_000_000_000n]),
    [BRIDGE_IFACE.encodeFunctionData("getBtcBlockchainBestChainHeight", [])]:
      BRIDGE_IFACE.encodeFunctionResult("getBtcBlockchainBestChainHeight", [875_000n]),
    [BRIDGE_IFACE.encodeFunctionData("getFeePerKb", [])]:
      BRIDGE_IFACE.encodeFunctionResult("getFeePerKb", [25_000n]),
    [BRIDGE_IFACE.encodeFunctionData("getEstimatedFeesForNextPegOutEvent", [])]:
      BRIDGE_IFACE.encodeFunctionResult("getEstimatedFeesForNextPegOutEvent", [18_500n]),
    [BRIDGE_IFACE.encodeFunctionData("getQueuedPegoutsCount", [])]:
      BRIDGE_IFACE.encodeFunctionResult("getQueuedPegoutsCount", [3n]),
  };

  return {
    getFeeData: vi.fn(),
    getBlock: vi.fn(),
    send: vi.fn(),
    estimateGas: vi.fn(),
    call: vi.fn().mockImplementation(async (tx: { to?: string; data?: string }) => {
      expect(tx.to).toBe(POWPEG_BRIDGE_ADDRESS);
      const result = tx.data ? responses[tx.data] : undefined;
      if (!result) throw new Error("Unexpected bridge calldata: " + String(tx.data));
      return result;
    }),
  };
}

describe("BridgeService", () => {
  it("returns default summary snapshot with all BigInt values serialized as strings", async () => {
    const mockProvider = createMockBridgeProvider();
    const service = new BridgeService(() => mockProvider);

    const res = await service.getBridgeState({ testnet: false });

    expect(res.success).toBe(true);
    expect(res.data?.mode).toBe("snapshot");
    if (res.data?.mode === "snapshot") {
      expect(res.data.snapshot).toEqual({
        federationAddress: "3MockFedAddress12345",
        minimumLockTxValue: "500000",
        lockingCap: "400000000000",
        btcBlockchainBestChainHeight: "875000",
        feePerKb: "25000",
        queuedPegoutsCount: "3",
      });
    }
    expect(() => JSON.stringify(res.data)).not.toThrow();
  });

  it("queries a single whitelisted read-only method", async () => {
    const mockProvider = createMockBridgeProvider();
    const service = new BridgeService(() => mockProvider);

    const res = await service.getBridgeState({
      testnet: true,
      method: "getEstimatedFeesForNextPegOutEvent",
    });

    expect(res.success).toBe(true);
    expect(res.data?.mode).toBe("single");
    if (res.data?.mode === "single") {
      expect(res.data.method).toBe("getEstimatedFeesForNextPegOutEvent");
      expect(res.data.result).toBe("18500");
    }
  });

  it("strictly rejects state-mutating PowPeg Bridge write methods", async () => {
    const mockProvider = createMockBridgeProvider();
    const service = new BridgeService(() => mockProvider);

    for (const blocked of [
      "registerBtcTransaction",
      "registerBtcCoinbaseTransaction",
      "receiveHeader",
      "releaseBtc",
    ]) {
      const res = await service.getBridgeState({
        testnet: true,
        method: blocked,
      });
      expect(res.success).toBe(false);
      expect(res.error).toMatch(/not allowed/i);
    }
    expect(mockProvider.call).not.toHaveBeenCalled();
  });
});
