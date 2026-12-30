import { describe, it, expect, vi } from "vitest";
import { AbiCoder, Interface } from "ethers";
import { SimulationService } from "../src/services/SimulationService.js";
import type { ReadOnlyRpcProvider } from "../src/utils/rpcProvider.js";

const ERC20_ABI = [
  "function balanceOf(address owner) view returns (uint256)",
  "function getPairInfo() view returns (address token0, uint256 reserve0)",
  "error InsufficientBalance(uint256 available, uint256 required)",
];

function createMockProvider(callImpl: ReadOnlyRpcProvider["call"]): ReadOnlyRpcProvider {
  return {
    getFeeData: vi.fn(),
    getBlock: vi.fn(),
    send: vi.fn(),
    estimateGas: vi.fn(),
    call: callImpl,
  };
}

describe("SimulationService", () => {
  it("executes raw hex calldata eth_call without invoking any signer", async () => {
    const callMock = vi.fn().mockResolvedValue("0x000000000000000000000000000000000000000000000000000000000000002a");
    const service = new SimulationService(() => createMockProvider(callMock));

    const res = await service.simulateCall({
      testnet: true,
      to: "0x1111111111111111111111111111111111111111",
      from: "0x2222222222222222222222222222222222222222",
      data: "0x70a082310000000000000000000000002222222222222222222222222222222222222222",
      blockTag: "latest",
    });

    expect(res.success).toBe(true);
    expect(res.reverted).toBe(false);
    expect(res.data?.rawResult).toBe(
      "0x000000000000000000000000000000000000000000000000000000000000002a"
    );
    expect(callMock).toHaveBeenCalledTimes(1);
  });

  it("encodes ABI calldata and decodes BigInt return values cleanly (unverified contracts supported)", async () => {
    const iface = new Interface(ERC20_ABI);
    const encodedReturn = iface.encodeFunctionResult("balanceOf", [1234567890123456789n]);
    const callMock = vi.fn().mockResolvedValue(encodedReturn);
    const service = new SimulationService(() => createMockProvider(callMock));

    const res = await service.simulateCall({
      testnet: false,
      to: "0x1111111111111111111111111111111111111111",
      abi: ERC20_ABI,
      functionName: "balanceOf",
      functionArgs: ["0x2222222222222222222222222222222222222222"],
    });

    expect(res.success).toBe(true);
    expect(res.data?.functionName).toBe("balanceOf");
    expect(res.data?.decodedResult).toBe("1234567890123456789");
    expect(() => JSON.stringify(res.data)).not.toThrow();
  });

  it("accepts JSON-string ABI and decodes multi-value tuple returns", async () => {
    const iface = new Interface(ERC20_ABI);
    const encodedReturn = iface.encodeFunctionResult("getPairInfo", [
      "0x3333333333333333333333333333333333333333",
      999n,
    ]);
    const callMock = vi.fn().mockResolvedValue(encodedReturn);
    const service = new SimulationService(() => createMockProvider(callMock));

    const res = await service.simulateCall({
      testnet: true,
      to: "0x1111111111111111111111111111111111111111",
      abi: JSON.stringify(ERC20_ABI),
      functionName: "getPairInfo",
    });

    expect(res.success).toBe(true);
    expect(res.data?.decodedResult).toEqual([
      "0x3333333333333333333333333333333333333333",
      "999",
    ]);
  });

  it("decodes Error(string) revert data (0x08c379a0)", async () => {
    const encodedReason = AbiCoder.defaultAbiCoder().encode(
      ["string"],
      ["Insufficient allowance"]
    );
    const revertHex = "0x08c379a0" + encodedReason.slice(2);
    const callMock = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("execution reverted"), { data: revertHex }));

    const service = new SimulationService(() => createMockProvider(callMock));
    const res = await service.simulateCall({
      testnet: true,
      to: "0x1111111111111111111111111111111111111111",
      data: "0x12345678",
    });

    expect(res.success).toBe(false);
    expect(res.reverted).toBe(true);
    expect(res.revert?.revertType).toBe("Error");
    expect(res.revert?.reason).toBe("Insufficient allowance");
  });

  it("decodes Panic(uint256) revert data (0x4e487b71) with human-readable reason", async () => {
    const encodedPanic = AbiCoder.defaultAbiCoder().encode(["uint256"], [0x11]);
    const revertHex = "0x4e487b71" + encodedPanic.slice(2);
    const callMock = vi.fn().mockRejectedValue({
      info: { error: { data: revertHex } },
    });

    const service = new SimulationService(() => createMockProvider(callMock));
    const res = await service.simulateCall({
      testnet: true,
      to: "0x1111111111111111111111111111111111111111",
      data: "0x12345678",
    });

    expect(res.success).toBe(false);
    expect(res.reverted).toBe(true);
    expect(res.revert?.revertType).toBe("Panic");
    expect(res.revert?.panicCode).toBe("0x11");
    expect(res.revert?.reason).toContain("Arithmetic overflow or underflow");
  });

  it("decodes custom Solidity errors when ABI is provided", async () => {
    const iface = new Interface(ERC20_ABI);
    const customErrData = iface.encodeErrorResult("InsufficientBalance", [100n, 500n]);
    const callMock = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("revert"), { data: customErrData }));

    const service = new SimulationService(() => createMockProvider(callMock));
    const res = await service.simulateCall({
      testnet: true,
      to: "0x1111111111111111111111111111111111111111",
      abi: ERC20_ABI,
      functionName: "balanceOf",
      functionArgs: ["0x2222222222222222222222222222222222222222"],
    });

    expect(res.success).toBe(false);
    expect(res.reverted).toBe(true);
    expect(res.revert?.revertType).toBe("CustomError");
    expect(res.revert?.customErrorName).toBe("InsufficientBalance");
    expect(res.revert?.customErrorArgs).toEqual(["100", "500"]);
  });

  it("validates mismatched abi / functionName inputs", async () => {
    const service = new SimulationService(() => createMockProvider(vi.fn()));

    const missingFn = await service.simulateCall({
      testnet: true,
      to: "0x1111111111111111111111111111111111111111",
      abi: ERC20_ABI,
    });
    expect(missingFn.success).toBe(false);
    expect(missingFn.error).toMatch(/functionName is required/i);

    const missingAbi = await service.simulateCall({
      testnet: true,
      to: "0x1111111111111111111111111111111111111111",
      functionName: "balanceOf",
    });
    expect(missingAbi.success).toBe(false);
    expect(missingAbi.error).toMatch(/abi is required/i);
  });
});
