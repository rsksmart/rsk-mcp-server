import { describe, it, expect } from "vitest";
import {
  ROOTSTOCK_MAINNET_CHAIN_ID,
  ROOTSTOCK_MAINNET_RPC,
  ROOTSTOCK_TESTNET_CHAIN_ID,
  ROOTSTOCK_TESTNET_RPC,
  createReadOnlyProvider,
  getChainId,
  getDefaultRpcUrl,
  getNetworkLabel,
  serializeJsonSafe,
  validateRpcUrl,
} from "../src/utils/rpcProvider.js";

describe("rpcProvider", () => {
  it("returns default mainnet and testnet RPC URLs, chain IDs, and labels", () => {
    expect(getDefaultRpcUrl(false)).toBe(ROOTSTOCK_MAINNET_RPC);
    expect(getDefaultRpcUrl(true)).toBe(ROOTSTOCK_TESTNET_RPC);
    expect(getChainId(false)).toBe(ROOTSTOCK_MAINNET_CHAIN_ID);
    expect(getChainId(true)).toBe(ROOTSTOCK_TESTNET_CHAIN_ID);
    expect(getNetworkLabel(false)).toBe("Rootstock Mainnet");
    expect(getNetworkLabel(true)).toBe("Rootstock Testnet");
  });

  it("validates http and https custom rpcUrl values", () => {
    expect(validateRpcUrl("https://my-node.example.com/rpc")).toBe(
      "https://my-node.example.com/rpc"
    );
    expect(validateRpcUrl("http://127.0.0.1:4444")).toBe("http://127.0.0.1:4444/");
  });

  it("rejects non-http(s), empty, and malformed rpcUrl values", () => {
    expect(() => validateRpcUrl("")).toThrow(/non-empty/i);
    expect(() => validateRpcUrl("not-a-url")).toThrow(/Invalid rpcUrl/i);
    expect(() => validateRpcUrl("ws://public-node.rsk.co")).toThrow(/Unsupported rpcUrl protocol/i);
    expect(() => validateRpcUrl("file:///etc/passwd")).toThrow(/Unsupported rpcUrl protocol/i);
    expect(() => validateRpcUrl("javascript:alert(1)")).toThrow(/Unsupported rpcUrl protocol/i);
  });

  it("creates read-only JsonRpcProvider instances for mainnet, testnet, and custom rpcUrl", () => {
    const mainnetProvider = createReadOnlyProvider({ testnet: false });
    const testnetProvider = createReadOnlyProvider({ testnet: true });
    const customProvider = createReadOnlyProvider({
      testnet: true,
      rpcUrl: "https://custom-rsk-testnet.example.com",
    });

    expect(mainnetProvider._getConnection().url).toBe(ROOTSTOCK_MAINNET_RPC);
    expect(testnetProvider._getConnection().url).toBe(ROOTSTOCK_TESTNET_RPC);
    expect(customProvider._getConnection().url).toBe(
      "https://custom-rsk-testnet.example.com/"
    );
  });

  it("serializes BigInts inside nested arrays and objects safely as strings", () => {
    const safe = serializeJsonSafe({
      amount: 123456789012345678901234567890n,
      nested: [1n, { inner: 42n }, "ok", null],
    });
    expect(safe).toEqual({
      amount: "123456789012345678901234567890",
      nested: ["1", { inner: "42" }, "ok", null],
    });
    expect(() => JSON.stringify(safe)).not.toThrow();
  });
});
