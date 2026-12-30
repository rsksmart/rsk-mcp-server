import { describe, it, expect } from "vitest";
import { GasService } from "../src/services/GasService.js";
import { BridgeService, POWPEG_BRIDGE_ADDRESS } from "../src/services/BridgeService.js";
import { RnsService } from "../src/services/RnsService.js";
import { SimulationService } from "../src/services/SimulationService.js";

const runLiveSmoke = process.env.RSK_LIVE_SMOKE === "1";

describe.skipIf(!runLiveSmoke)("Rootstock Testnet Live RPC Smoke Tests", () => {
  it("fetches live gas info from Rootstock Testnet", async () => {
    const service = new GasService();
    const res = await service.getGasInfo({ testnet: true });
    expect(res.success).toBe(true);
    expect(BigInt(res.data!.blockNumber)).toBeGreaterThan(0n);
    expect(BigInt(res.data!.gasPriceWei)).toBeGreaterThan(0n);
  }, 20000);

  it("fetches live PowPeg Bridge snapshot from Rootstock Testnet", async () => {
    const service = new BridgeService();
    const res = await service.getBridgeState({ testnet: true });
    expect(res.success).toBe(true);
    expect(res.data?.mode).toBe("snapshot");
    if (res.data?.mode === "snapshot") {
      expect(res.data.snapshot.federationAddress.length).toBeGreaterThan(10);
      expect(BigInt(res.data.snapshot.btcBlockchainBestChainHeight)).toBeGreaterThan(0n);
    }
  }, 20000);

  it("queries RNS registry cleanly on Rootstock Testnet", async () => {
    const service = new RnsService();
    const res = await service.resolveRns({
      testnet: true,
      nameOrAddress: "nonexistent-smoke-test-domain-xyz12345.rsk",
    });
    expect(res.success).toBe(true);
    expect(res.data?.found).toBe(false);
  }, 20000);

  it("simulates a read-only ABI call against PowPeg Bridge on Rootstock Testnet", async () => {
    const service = new SimulationService();
    const res = await service.simulateCall({
      testnet: true,
      to: POWPEG_BRIDGE_ADDRESS,
      abi: ["function getMinimumLockTxValue() view returns (int256)"],
      functionName: "getMinimumLockTxValue",
    });
    expect(res.success).toBe(true);
    expect(BigInt(String(res.data!.decodedResult))).toBeGreaterThan(0n);
  }, 20000);
});
