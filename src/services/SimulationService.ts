import { Interface } from "ethers";
import type { InterfaceAbi, TransactionRequest } from "ethers";
import {
  createReadOnlyProvider,
  getNetworkLabel,
  serializeJsonSafe,
  type ReadOnlyProviderFactory,
} from "../utils/rpcProvider.js";
import { parseValueToWei, validateHexAddress } from "./GasService.js";
import {
  decodeRevertData,
  extractRevertData,
  type DecodedRevert,
} from "../utils/revertDecoder.js";

const HEX_DATA_REGEX = /^0x([a-fA-F0-9]{2})*$/;

export interface SimulateCallParams {
  testnet: boolean;
  to: string;
  from?: string;
  data?: string;
  value?: string;
  abi?: string | Array<unknown>;
  functionName?: string;
  functionArgs?: Array<unknown>;
  blockTag?: string;
  rpcUrl?: string;
}

export interface SimulateCallData {
  network: string;
  to: string;
  from?: string;
  blockTag: string;
  calldata: string;
  rawResult: string;
  functionName?: string;
  decodedResult?: unknown;
}

export interface SimulateCallResult {
  success: boolean;
  reverted?: boolean;
  data?: SimulateCallData;
  revert?: DecodedRevert;
  error?: string;
}

function parseAbiInput(abi: string | Array<unknown>): Interface {
  let parsed: unknown = abi;
  if (typeof abi === "string") {
    try {
      parsed = JSON.parse(abi);
    } catch {
      throw new Error("Invalid ABI JSON string. Provide a valid JSON array or array of ABI fragments.");
    }
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error("ABI must be a non-empty array of JSON or human-readable ABI fragments.");
  }
  return new Interface(parsed as InterfaceAbi);
}

function formatDecodedResult(decoded: ReadonlyArray<unknown>): unknown {
  if (decoded.length === 0) return null;
  if (decoded.length === 1) return serializeJsonSafe(decoded[0]);
  return Array.from(decoded).map((item) => serializeJsonSafe(item));
}

export class SimulationService {
  private readonly providerFactory: ReadOnlyProviderFactory;

  constructor(providerFactory: ReadOnlyProviderFactory = createReadOnlyProvider) {
    this.providerFactory = providerFactory;
  }

  public async simulateCall(params: SimulateCallParams): Promise<SimulateCallResult> {
    let iface: Interface | undefined;
    let toAddress: string;
    let fromAddress: string | undefined;
    let calldata: string;
    let valueWei: bigint | undefined;
    const blockTag = params.blockTag?.trim() || "latest";

    try {
      toAddress = validateHexAddress(params.to, "to");
      if (params.from !== undefined) {
        fromAddress = validateHexAddress(params.from, "from");
      }
      if (params.value !== undefined) {
        valueWei = parseValueToWei(params.value);
      }

      const hasAbi = params.abi !== undefined;
      const hasFn = params.functionName !== undefined && params.functionName.trim().length > 0;

      if (hasAbi && !hasFn) {
        return {
          success: false,
          error: "functionName is required when abi is provided.",
        };
      }
      if (hasFn && !hasAbi) {
        return {
          success: false,
          error: "abi is required when functionName is provided.",
        };
      }

      if (hasAbi && hasFn) {
        iface = parseAbiInput(params.abi!);
        calldata = iface.encodeFunctionData(
          params.functionName!.trim(),
          params.functionArgs ?? []
        );
      } else if (params.data !== undefined) {
        const trimmedData = params.data.trim();
        if (!HEX_DATA_REGEX.test(trimmedData)) {
          return {
            success: false,
            error: `Invalid hex data: "${params.data}". Expected 0x-prefixed even-length hex string.`,
          };
        }
        calldata = trimmedData;
      } else {
        calldata = "0x";
      }
    } catch (error) {
      return {
        success: false,
        error: `Invalid simulation parameters: ${error instanceof Error ? error.message : String(error)}`,
      };
    }

    try {
      const provider = this.providerFactory({
        testnet: params.testnet,
        rpcUrl: params.rpcUrl,
      });

      const txRequest: TransactionRequest = {
        to: toAddress,
        data: calldata,
        blockTag,
      };
      if (fromAddress !== undefined) {
        txRequest.from = fromAddress;
      }
      if (valueWei !== undefined) {
        txRequest.value = valueWei;
      }

      const rawResult = await provider.call(txRequest);

      let decodedResult: unknown = undefined;
      if (iface && params.functionName) {
        const decoded = iface.decodeFunctionResult(
          params.functionName.trim(),
          rawResult
        );
        decodedResult = formatDecodedResult(decoded);
      }

      return {
        success: true,
        reverted: false,
        data: {
          network: getNetworkLabel(params.testnet),
          to: toAddress,
          ...(fromAddress ? { from: fromAddress } : {}),
          blockTag,
          calldata,
          rawResult,
          ...(params.functionName ? { functionName: params.functionName.trim() } : {}),
          ...(decodedResult !== undefined ? { decodedResult } : {}),
        },
      };
    } catch (error) {
      const revertData = extractRevertData(error);
      if (revertData !== null) {
        const decoded = decodeRevertData(revertData, iface);
        return {
          success: false,
          reverted: true,
          revert: decoded,
          error: `Simulation reverted (${decoded.revertType}): ${decoded.reason}`,
        };
      }

      const msg = error instanceof Error ? error.message : String(error);
      return {
        success: false,
        reverted: false,
        error: `Simulation failed: ${msg}`,
      };
    }
  }
}
