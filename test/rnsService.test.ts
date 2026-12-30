import { describe, it, expect, vi } from "vitest";
import { Interface, ZeroAddress, namehash } from "ethers";
import {
  RNS_REGISTRY_MAINNET,
  RNS_REGISTRY_TESTNET,
  RnsService,
} from "../src/services/RnsService.js";
import type { ReadOnlyRpcProvider } from "../src/utils/rpcProvider.js";

const REGISTRY_IFACE = new Interface([
  "function resolver(bytes32 node) view returns (address)",
]);
const FORWARD_IFACE = new Interface([
  "function addr(bytes32 node) view returns (address)",
]);
const REVERSE_IFACE = new Interface([
  "function name(bytes32 node) view returns (string)",
]);

function createMockProvider(callImpl: ReadOnlyRpcProvider["call"]): ReadOnlyRpcProvider {
  return {
    getFeeData: vi.fn(),
    getBlock: vi.fn(),
    send: vi.fn(),
    estimateGas: vi.fn(),
    call: callImpl,
  };
}

describe("RnsService", () => {
  it("resolves forward .rsk domain and auto-appends .rsk when omitted", async () => {
    const resolverAddr = "0x4444444444444444444444444444444444444444";
    const resolvedAddr = "0x5555555555555555555555555555555555555555";
    const expectedNode = namehash("alice.rsk");

    const callMock = vi.fn().mockImplementation(async (tx: { to?: string; data?: string }) => {
      if (tx.to === RNS_REGISTRY_MAINNET) {
        expect(tx.data).toBe(REGISTRY_IFACE.encodeFunctionData("resolver", [expectedNode]));
        return REGISTRY_IFACE.encodeFunctionResult("resolver", [resolverAddr]);
      }
      if (tx.to === resolverAddr) {
        expect(tx.data).toBe(FORWARD_IFACE.encodeFunctionData("addr", [expectedNode]));
        return FORWARD_IFACE.encodeFunctionResult("addr", [resolvedAddr]);
      }
      throw new Error("Unexpected call");
    });

    const service = new RnsService(() => createMockProvider(callMock));

    const resWithoutSuffix = await service.resolveRns({
      testnet: false,
      nameOrAddress: "alice",
    });
    expect(resWithoutSuffix.success).toBe(true);
    expect(resWithoutSuffix.data?.found).toBe(true);
    expect(resWithoutSuffix.data?.domain).toBe("alice.rsk");
    expect(resWithoutSuffix.data?.address).toBe(resolvedAddr);

    const resWithSuffix = await service.resolveRns({
      testnet: false,
      nameOrAddress: "ALICE.RSK",
    });
    expect(resWithSuffix.success).toBe(true);
    expect(resWithSuffix.data?.found).toBe(true);
    expect(resWithSuffix.data?.domain).toBe("alice.rsk");
    expect(resWithSuffix.data?.address).toBe(resolvedAddr);
  });

  it("performs reverse resolution automatically for 0x addresses on testnet", async () => {
    const targetAddr = "0x6666666666666666666666666666666666666666";
    const resolverAddr = "0x7777777777777777777777777777777777777777";
    const reverseNode = namehash(targetAddr.slice(2) + ".addr.reverse");

    const callMock = vi.fn().mockImplementation(async (tx: { to?: string; data?: string }) => {
      if (tx.to === RNS_REGISTRY_TESTNET) {
        expect(tx.data).toBe(REGISTRY_IFACE.encodeFunctionData("resolver", [reverseNode]));
        return REGISTRY_IFACE.encodeFunctionResult("resolver", [resolverAddr]);
      }
      if (tx.to === resolverAddr) {
        expect(tx.data).toBe(REVERSE_IFACE.encodeFunctionData("name", [reverseNode]));
        return REVERSE_IFACE.encodeFunctionResult("name", ["bob.rsk"]);
      }
      throw new Error("Unexpected call");
    });

    const service = new RnsService(() => createMockProvider(callMock));
    const res = await service.resolveRns({
      testnet: true,
      nameOrAddress: targetAddr,
    });

    expect(res.success).toBe(true);
    expect(res.data?.direction).toBe("reverse");
    expect(res.data?.found).toBe(true);
    expect(res.data?.domain).toBe("bob.rsk");
    expect(res.data?.address).toBe(targetAddr);
  });

  it("returns structured not-found result when domain has zero resolver", async () => {
    const callMock = vi
      .fn()
      .mockResolvedValue(REGISTRY_IFACE.encodeFunctionResult("resolver", [ZeroAddress]));
    const service = new RnsService(() => createMockProvider(callMock));

    const res = await service.resolveRns({
      testnet: true,
      nameOrAddress: "unregistered-example.rsk",
    });

    expect(res.success).toBe(true);
    expect(res.data?.found).toBe(false);
    expect(res.data?.reason).toMatch(/not registered/i);
  });

  it("returns structured not-found result when reverse resolver is unset", async () => {
    const callMock = vi
      .fn()
      .mockResolvedValue(REGISTRY_IFACE.encodeFunctionResult("resolver", [ZeroAddress]));
    const service = new RnsService(() => createMockProvider(callMock));

    const res = await service.resolveRns({
      testnet: false,
      nameOrAddress: "0x8888888888888888888888888888888888888888",
      reverse: true,
    });

    expect(res.success).toBe(true);
    expect(res.data?.found).toBe(false);
    expect(res.data?.direction).toBe("reverse");
  });

  it("rejects invalid address when reverse: true is forced", async () => {
    const service = new RnsService(() => createMockProvider(vi.fn()));

    const res = await service.resolveRns({
      testnet: true,
      nameOrAddress: "not-an-address",
      reverse: true,
    });

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Invalid address/i);
  });
});
