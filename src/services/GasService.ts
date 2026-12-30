import { formatEther, formatUnits, parseEther } from "ethers";
import type { TransactionRequest } from "ethers";
import {
  createReadOnlyProvider,
  getNetworkLabel,
  type ReadOnlyProviderFactory,
} from "../utils/rpcProvider.js";

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;
const HEX_DATA_REGEX = /^0x([a-fA-F0-9]{2})*$/;
const STANDARD_TRANSFER_GAS = 21000n;

export interface GasInfoParams {
  testnet: boolean;
  rpcUrl?: string;
}

export interface GasInfoData {
  network: string;
  blockNumber: string;
  gasPriceWei: string;
  gasPriceGwei: string;
  minimumGasPriceWei: string | null;
  minimumGasPriceGwei: string | null;
  gasLimit: string;
  gasUsed: string;
  blockUtilizationPercent: number;
  standardTransferGas: string;
  standardTransferCostWei: string;
  standardTransferCostRbtc: string;
}

export interface GasInfoResult {
  success: boolean;
  data?: GasInfoData;
  error?: string;
}

export interface EstimateGasParams {
  testnet: boolean;
  to?: string;
  from?: string;
  value?: string;
  data?: string;
  rpcUrl?: string;
}

export interface GasBufferEstimate {
  gas: string;
  feeWei: string;
  feeRbtc: string;
}

export interface EstimateGasData {
  network: string;
  estimatedGas: string;
  gasPriceWei: string;
  gasPriceGwei: string;
  estimatedFeeWei: string;
  estimatedFeeRbtc: string;
  buffer10Percent: GasBufferEstimate;
  buffer20Percent: GasBufferEstimate;
}

export interface EstimateGasResult {
  success: boolean;
  data?: EstimateGasData;
  error?: string;
}

interface RawRpcBlock {
  number?: string;
  gasLimit?: string;
  gasUsed?: string;
  minimumGasPrice?: string;
}

function parseHexOrDecimalBigInt(raw: unknown): bigint | null {
  if (typeof raw === "bigint") return raw;
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) {
    return BigInt(raw);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^0x[0-9a-fA-F]+$/.test(trimmed) || /^\d+$/.test(trimmed)) {
      return BigInt(trimmed);
    }
  }
  return null;
}

/**
 * Parses a transaction value string into wei (bigint).
 * - Non-negative integer string (e.g. "1000000000000000") or hex ("0x..."): treated as wei.
 * - Decimal string containing "." (e.g. "0.01") or suffixed with "RBTC": treated as RBTC.
 */
export function parseValueToWei(value: string): bigint {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error("Value cannot be empty.");
  }
  if (trimmed.startsWith("-")) {
    throw new Error(`Invalid negative value: "${value}".`);
  }

  const rbtcSuffixMatch = trimmed.match(/^([0-9]+(?:\.[0-9]+)?)\s*rbtc$/i);
  if (rbtcSuffixMatch) {
    return parseEther(rbtcSuffixMatch[1]);
  }

  if (/^\d+\.\d+$/.test(trimmed)) {
    return parseEther(trimmed);
  }

  if (/^0x[0-9a-fA-F]+$/.test(trimmed) || /^\d+$/.test(trimmed)) {
    return BigInt(trimmed);
  }

  throw new Error(
    `Invalid value "${value}". Provide wei as a non-negative integer/hex string (e.g., "1000000000000000") or RBTC as a decimal/suffixed string (e.g., "0.01" or "0.01 RBTC").`
  );
}

export function validateHexAddress(address: string, fieldName: string): string {
  const trimmed = address.trim();
  if (!ADDRESS_REGEX.test(trimmed)) {
    throw new Error(
      `Invalid ${fieldName} address: "${address}". Expected a 20-byte 0x-prefixed hex address.`
    );
  }
  return trimmed.toLowerCase();
}

function formatRpcError(error: unknown): string {
  if (error && typeof error === "object") {
    const err = error as Record<string, unknown>;
    const shortMessage = typeof err.shortMessage === "string" ? err.shortMessage : undefined;
    const reason = typeof err.reason === "string" ? err.reason : undefined;
    const message = typeof err.message === "string" ? err.message : undefined;
    if (reason && shortMessage && !shortMessage.includes(reason)) {
      return `${shortMessage} (reason: ${reason})`;
    }
    if (reason) return `Execution reverted: ${reason}`;
    if (shortMessage) return shortMessage;
    if (message) return message;
  }
  return String(error);
}

export class GasService {
  private readonly providerFactory: ReadOnlyProviderFactory;

  constructor(providerFactory: ReadOnlyProviderFactory = createReadOnlyProvider) {
    this.providerFactory = providerFactory;
  }

  public async getGasInfo(params: GasInfoParams): Promise<GasInfoResult> {
    try {
      const provider = this.providerFactory({
        testnet: params.testnet,
        rpcUrl: params.rpcUrl,
      });

      const [feeData, rawBlockResult] = await Promise.all([
        provider.getFeeData(),
        provider.send("eth_getBlockByNumber", ["latest", false]),
      ]);

      let gasPrice = feeData.gasPrice;
      if (gasPrice === null || gasPrice === undefined) {
        const rawGasPrice = await provider.send("eth_gasPrice", []);
        gasPrice = parseHexOrDecimalBigInt(rawGasPrice);
      }
      if (gasPrice === null || gasPrice === undefined) {
        return {
          success: false,
          error: "Unable to determine gasPrice from Rootstock RPC node.",
        };
      }

      const rawBlock = (rawBlockResult ?? {}) as RawRpcBlock;
      const blockNumber = parseHexOrDecimalBigInt(rawBlock.number);
      const gasLimit = parseHexOrDecimalBigInt(rawBlock.gasLimit);
      const gasUsed = parseHexOrDecimalBigInt(rawBlock.gasUsed);
      const minimumGasPrice = parseHexOrDecimalBigInt(rawBlock.minimumGasPrice);

      if (blockNumber === null || gasLimit === null || gasUsed === null) {
        return {
          success: false,
          error: "Unable to read latest block gas metrics from Rootstock RPC node.",
        };
      }

      const utilizationPercent =
        gasLimit > 0n ? Number((gasUsed * 10000n) / gasLimit) / 100 : 0;

      const standardTransferCostWei = gasPrice * STANDARD_TRANSFER_GAS;

      return {
        success: true,
        data: {
          network: getNetworkLabel(params.testnet),
          blockNumber: blockNumber.toString(),
          gasPriceWei: gasPrice.toString(),
          gasPriceGwei: formatUnits(gasPrice, "gwei"),
          minimumGasPriceWei: minimumGasPrice !== null ? minimumGasPrice.toString() : null,
          minimumGasPriceGwei:
            minimumGasPrice !== null ? formatUnits(minimumGasPrice, "gwei") : null,
          gasLimit: gasLimit.toString(),
          gasUsed: gasUsed.toString(),
          blockUtilizationPercent: utilizationPercent,
          standardTransferGas: STANDARD_TRANSFER_GAS.toString(),
          standardTransferCostWei: standardTransferCostWei.toString(),
          standardTransferCostRbtc: formatEther(standardTransferCostWei),
        },
      };
    } catch (error) {
      return {
        success: false,
        error: `Failed to fetch gas info: ${formatRpcError(error)}`,
      };
    }
  }

  public async estimateGas(params: EstimateGasParams): Promise<EstimateGasResult> {
    try {
      if (!params.to && !params.data) {
        return {
          success: false,
          error: "At least one of 'to' or 'data' must be provided to estimate gas.",
        };
      }

      const txRequest: TransactionRequest = {};

      if (params.to !== undefined) {
        txRequest.to = validateHexAddress(params.to, "to");
      }

      if (params.from !== undefined) {
        txRequest.from = validateHexAddress(params.from, "from");
      }

      if (params.value !== undefined) {
        txRequest.value = parseValueToWei(params.value);
      }

      if (params.data !== undefined) {
        const trimmedData = params.data.trim();
        if (!HEX_DATA_REGEX.test(trimmedData)) {
          return {
            success: false,
            error: `Invalid hex calldata: "${params.data}". Expected 0x-prefixed even-length hex string.`,
          };
        }
        txRequest.data = trimmedData;
      }

      const provider = this.providerFactory({
        testnet: params.testnet,
        rpcUrl: params.rpcUrl,
      });

      const [estimatedGas, feeData] = await Promise.all([
        provider.estimateGas(txRequest),
        provider.getFeeData(),
      ]);

      let gasPrice = feeData.gasPrice;
      if (gasPrice === null || gasPrice === undefined) {
        const rawGasPrice = await provider.send("eth_gasPrice", []);
        gasPrice = parseHexOrDecimalBigInt(rawGasPrice) ?? 0n;
      }

      const estimatedFeeWei = estimatedGas * gasPrice;
      const gas10 = (estimatedGas * 110n + 99n) / 100n;
      const fee10Wei = gas10 * gasPrice;
      const gas20 = (estimatedGas * 120n + 99n) / 100n;
      const fee20Wei = gas20 * gasPrice;

      return {
        success: true,
        data: {
          network: getNetworkLabel(params.testnet),
          estimatedGas: estimatedGas.toString(),
          gasPriceWei: gasPrice.toString(),
          gasPriceGwei: formatUnits(gasPrice, "gwei"),
          estimatedFeeWei: estimatedFeeWei.toString(),
          estimatedFeeRbtc: formatEther(estimatedFeeWei),
          buffer10Percent: {
            gas: gas10.toString(),
            feeWei: fee10Wei.toString(),
            feeRbtc: formatEther(fee10Wei),
          },
          buffer20Percent: {
            gas: gas20.toString(),
            feeWei: fee20Wei.toString(),
            feeRbtc: formatEther(fee20Wei),
          },
        },
      };
    } catch (error) {
      return {
        success: false,
        error: `Failed to estimate gas: ${formatRpcError(error)}`,
      };
    }
  }
}
