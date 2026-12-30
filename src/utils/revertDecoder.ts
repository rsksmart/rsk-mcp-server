import { AbiCoder, Interface } from "ethers";
import { serializeJsonSafe } from "./rpcProvider.js";

const ERROR_STRING_SELECTOR = "0x08c379a0"; // Error(string)
const PANIC_UINT256_SELECTOR = "0x4e487b71"; // Panic(uint256)

export const SOLIDITY_PANIC_REASONS: Record<number, string> = {
  0x00: "Generic compiler-inserted panic",
  0x01: "Assertion violated (assert(false))",
  0x11: "Arithmetic overflow or underflow",
  0x12: "Division or modulo by zero",
  0x21: "Invalid enum value conversion",
  0x22: "Storage byte array incorrectly encoded",
  0x31: "Pop on an empty array",
  0x32: "Array index out of bounds",
  0x41: "Out of memory (too much memory allocated)",
  0x51: "Called a zero-initialized function pointer",
};

export interface DecodedRevert {
  revertType: "Error" | "Panic" | "CustomError" | "Raw";
  reason: string;
  panicCode?: string;
  customErrorName?: string;
  customErrorArgs?: unknown[];
  rawData: string;
}

/**
 * Decodes EVM revert bytes into Error(string), Panic(uint256), ABI custom error,
 * or raw hex fallback.
 */
export function decodeRevertData(
  revertData: string,
  abiInterface?: Interface
): DecodedRevert {
  const normalized = revertData.trim();
  const lower = normalized.toLowerCase();

  if (lower.startsWith(ERROR_STRING_SELECTOR) && normalized.length >= 10) {
    try {
      const [reason] = AbiCoder.defaultAbiCoder().decode(
        ["string"],
        "0x" + normalized.slice(10)
      );
      return {
        revertType: "Error",
        reason: String(reason),
        rawData: normalized,
      };
    } catch {
      // Fall through if malformed Error(string)
    }
  }

  if (lower.startsWith(PANIC_UINT256_SELECTOR) && normalized.length >= 10) {
    try {
      const [codeBigInt] = AbiCoder.defaultAbiCoder().decode(
        ["uint256"],
        "0x" + normalized.slice(10)
      );
      const codeNum = Number(codeBigInt);
      const hexCode = "0x" + BigInt(codeBigInt).toString(16).padStart(2, "0");
      const description =
        SOLIDITY_PANIC_REASONS[codeNum] ?? `Unknown Solidity panic code (${hexCode})`;
      return {
        revertType: "Panic",
        reason: `Panic(${hexCode}): ${description}`,
        panicCode: hexCode,
        rawData: normalized,
      };
    } catch {
      // Fall through if malformed Panic(uint256)
    }
  }

  if (abiInterface && normalized.length >= 10) {
    try {
      const parsed = abiInterface.parseError(normalized);
      if (parsed) {
        const args = Array.from(parsed.args).map((a) => serializeJsonSafe(a));
        return {
          revertType: "CustomError",
          reason: `Custom error ${parsed.name}(${args.map((a) => JSON.stringify(a)).join(", ")})`,
          customErrorName: parsed.name,
          customErrorArgs: args,
          rawData: normalized,
        };
      }
    } catch {
      // Fall through to Raw
    }
  }

  return {
    revertType: "Raw",
    reason:
      normalized === "0x"
        ? "Execution reverted without a revert reason (empty data)"
        : `Execution reverted with raw data: ${normalized}`,
    rawData: normalized,
  };
}

/**
 * Extracts 0x-prefixed revert data from common ethers v6 / JSON-RPC error shapes.
 */
export function extractRevertData(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;

  const candidates: unknown[] = [];
  const err = error as Record<string, unknown>;
  candidates.push(err.data);

  if (err.info && typeof err.info === "object") {
    const info = err.info as Record<string, unknown>;
    if (info.error && typeof info.error === "object") {
      candidates.push((info.error as Record<string, unknown>).data);
    }
  }

  if (err.error && typeof err.error === "object") {
    candidates.push((err.error as Record<string, unknown>).data);
  }

  if (err.cause && typeof err.cause === "object") {
    const nested = extractRevertData(err.cause);
    if (nested) return nested;
  }

  for (const candidate of candidates) {
    if (typeof candidate === "string" && /^0x[0-9a-fA-F]*$/.test(candidate)) {
      return candidate;
    }
  }

  return null;
}
