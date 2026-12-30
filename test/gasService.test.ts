import { describe, it, expect, vi } from "vitest";
import { FeeData } from "ethers";
import { GasService, parseValueToWei } from "../src/services/GasService.js";
import type { ReadOnlyRpcProvider } from "../src/utils/rpcProvider.js";

function createMockProvider(overrides: Partial<ReadOnlyRpcProvider> = {}): ReadOnlyRpcProvider {
  return {
    getFeeData: vi.fn().mockResolvedValue(new FeeData(60_000_000n, null, null)),
    getBlock: vi.fn().mockResolvedValue(null),
    send: vi.fn().mockResolvedValue({
      number: "0x668a00",
      gasLimit: "0x67c280",
      gasUsed: "0x19f0a0",
      minimumGasPrice: "0x3938700",
    }),
    estimateGas: vi.fn().mockResolvedValue(21000n),
    call: vi.fn().mockResolvedValue("0x"),
    ...overrides,
  };
}

describe("GasService", () => {
  describe("parseValueToWei", () => {
    it("parses wei integers, hex strings, RBTC decimals, and RBTC-suffixed strings", () => {
      expect(parseValueToWei("1000000000000000")).toBe(1000000000000000n);
      expect(parseValueToWei("0xde0b6b3a7640000")).toBe(1000000000000000000n);
      expect(parseValueToWei("0.01")).toBe(10000000000000000n);
      expect(parseValueToWei("0.5 RBTC")).toBe(500000000000000000n);
      expect(parseValueToWei("2 rbtc")).toBe(2000000000000000000n);
    });

    it("rejects negative or invalid values", () => {
      expect(() => parseValueToWei("")).toThrow();
      expect(() => parseValueToWei("-10")).toThrow(/negative/i);
      expect(() => parseValueToWei("abc")).toThrow(/Invalid value/i);
    });
  });

  describe("getGasInfo", () => {
    it("returns full gas info including minimumGasPrice when reported by node", async () => {
      const mockProvider = createMockProvider();
      const service = new GasService(() => mockProvider);

      const res = await service.getGasInfo({ testnet: true });

      expect(res.success).toBe(true);
      expect(res.data).toBeDefined();
      expect(res.data?.network).toBe("Rootstock Testnet");
      expect(res.data?.blockNumber).toBe("6720000");
      expect(res.data?.gasPriceWei).toBe("60000000");
      expect(res.data?.gasPriceGwei).toBe("0.06");
      expect(res.data?.minimumGasPriceWei).toBe("60000000");
      expect(res.data?.minimumGasPriceGwei).toBe("0.06");
      expect(res.data?.gasLimit).toBe("6800000");
      expect(res.data?.gasUsed).toBe("1700000");
      expect(res.data?.blockUtilizationPercent).toBe(25);
      expect(res.data?.standardTransferGas).toBe("21000");
      expect(res.data?.standardTransferCostWei).toBe((21000n * 60_000_000n).toString());
    });

    it("gracefully sets minimumGasPrice to null when node omits it", async () => {
      const mockProvider = createMockProvider({
        send: vi.fn().mockResolvedValue({
          number: "0x10",
          gasLimit: "0x67c280",
          gasUsed: "0x0",
        }),
      });
      const service = new GasService(() => mockProvider);

      const res = await service.getGasInfo({ testnet: false });

      expect(res.success).toBe(true);
      expect(res.data?.network).toBe("Rootstock Mainnet");
      expect(res.data?.minimumGasPriceWei).toBeNull();
      expect(res.data?.minimumGasPriceGwei).toBeNull();
    });

    it("falls back to eth_gasPrice when feeData.gasPrice is null", async () => {
      const sendMock = vi.fn().mockImplementation(async (method: string) => {
        if (method === "eth_getBlockByNumber") {
          return { number: "0x1", gasLimit: "0x100000", gasUsed: "0x5000" };
        }
        if (method === "eth_gasPrice") {
          return "0x3938700";
        }
        return null;
      });
      const mockProvider = createMockProvider({
        getFeeData: vi.fn().mockResolvedValue(new FeeData(null, null, null)),
        send: sendMock,
      });
      const service = new GasService(() => mockProvider);

      const res = await service.getGasInfo({ testnet: true });

      expect(res.success).toBe(true);
      expect(res.data?.gasPriceWei).toBe("60000000");
      expect(sendMock).toHaveBeenCalledWith("eth_gasPrice", []);
    });
  });

  describe("estimateGas", () => {
    it("estimates gas, wei/RBTC fees, and +10% / +20% buffers for valid tx", async () => {
      const mockProvider = createMockProvider({
        estimateGas: vi.fn().mockResolvedValue(50000n),
      });
      const service = new GasService(() => mockProvider);

      const res = await service.estimateGas({
        testnet: true,
        to: "0x1111111111111111111111111111111111111111",
        from: "0x2222222222222222222222222222222222222222",
        value: "0.01",
        data: "0xa9059cbb",
      });

      expect(res.success).toBe(true);
      expect(res.data?.estimatedGas).toBe("50000");
      expect(res.data?.estimatedFeeWei).toBe((50000n * 60_000_000n).toString());
      expect(res.data?.buffer10Percent.gas).toBe("55000");
      expect(res.data?.buffer20Percent.gas).toBe("60000");
    });

    it("rejects invalid addresses and empty tx requests", async () => {
      const mockProvider = createMockProvider();
      const service = new GasService(() => mockProvider);

      const emptyRes = await service.estimateGas({ testnet: true });
      expect(emptyRes.success).toBe(false);
      expect(emptyRes.error).toMatch(/to.*data/i);

      const badTo = await service.estimateGas({
        testnet: true,
        to: "0xnotanaddress",
      });
      expect(badTo.success).toBe(false);
      expect(badTo.error).toMatch(/Invalid to address/i);

      const badData = await service.estimateGas({
        testnet: true,
        to: "0x1111111111111111111111111111111111111111",
        data: "0x123",
      });
      expect(badData.success).toBe(false);
      expect(badData.error).toMatch(/Invalid hex calldata/i);
    });

    it("formats execution revert errors cleanly", async () => {
      const revertErr = Object.assign(new Error("call revert exception"), {
        reason: "ERC20: transfer amount exceeds balance",
        shortMessage: "execution reverted",
      });
      const mockProvider = createMockProvider({
        estimateGas: vi.fn().mockRejectedValue(revertErr),
      });
      const service = new GasService(() => mockProvider);

      const res = await service.estimateGas({
        testnet: false,
        to: "0x1111111111111111111111111111111111111111",
        data: "0xa9059cbb",
      });

      expect(res.success).toBe(false);
      expect(res.error).toContain("ERC20: transfer amount exceeds balance");
    });
  });
});
