import { JsonRpcProvider, Network } from "ethers";
import type { FeeData, TransactionRequest, Block } from "ethers";

export const ROOTSTOCK_MAINNET_RPC = "https://public-node.rsk.co";
export const ROOTSTOCK_TESTNET_RPC = "https://public-node.testnet.rsk.co";

export const ROOTSTOCK_MAINNET_CHAIN_ID = 30;
export const ROOTSTOCK_TESTNET_CHAIN_ID = 31;

export interface RpcProviderOptions {
  testnet: boolean;
  rpcUrl?: string;
}

/**
 * Minimal strictly read-only RPC provider surface used by read-only and
 * simulation services. Contains no signer, wallet, or state-mutating methods.
 */
export interface ReadOnlyRpcProvider {
  getFeeData(): Promise<FeeData>;
  getBlock(blockHashOrBlockTag: string | number): Promise<Block | null>;
  send(method: string, params: Array<unknown> | Record<string, unknown>): Promise<unknown>;
  estimateGas(tx: TransactionRequest): Promise<bigint>;
  call(tx: TransactionRequest): Promise<string>;
}

export type ReadOnlyProviderFactory = (
  options: RpcProviderOptions
) => ReadOnlyRpcProvider;

/**
 * Validates that a custom RPC URL uses http or https.
 */
export function validateRpcUrl(rpcUrl: string): string {
  const trimmed = rpcUrl.trim();
  if (!trimmed) {
    throw new Error("Custom rpcUrl must be a non-empty http or https URL.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid rpcUrl format: "${rpcUrl}". Must be a valid http or https URL.`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Unsupported rpcUrl protocol "${parsed.protocol}". Only http: and https: are allowed.`
    );
  }

  return parsed.toString();
}

export function getDefaultRpcUrl(testnet: boolean): string {
  return testnet ? ROOTSTOCK_TESTNET_RPC : ROOTSTOCK_MAINNET_RPC;
}

export function getChainId(testnet: boolean): number {
  return testnet ? ROOTSTOCK_TESTNET_CHAIN_ID : ROOTSTOCK_MAINNET_CHAIN_ID;
}

export function getNetworkLabel(testnet: boolean): string {
  return testnet ? "Rootstock Testnet" : "Rootstock Mainnet";
}

/**
 * Creates a strictly read-only ethers v6 JsonRpcProvider for Rootstock
 * Mainnet (chainId 30) or Testnet (chainId 31), with optional custom rpcUrl.
 */
export function createReadOnlyProvider(options: RpcProviderOptions): JsonRpcProvider {
  const url = options.rpcUrl
    ? validateRpcUrl(options.rpcUrl)
    : getDefaultRpcUrl(options.testnet);

  const chainId = getChainId(options.testnet);
  const network = Network.from({
    name: options.testnet ? "rootstock-testnet" : "rootstock-mainnet",
    chainId,
  });

  return new JsonRpcProvider(url, network, {
    staticNetwork: network,
  });
}

/**
 * Recursively converts BigInt values (and ethers Result objects) into
 * JSON-safe representations with all BigInts serialized as decimal strings.
 */
export function serializeJsonSafe(value: unknown): unknown {
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => serializeJsonSafe(item));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = serializeJsonSafe(v);
    }
    return out;
  }
  return value;
}
