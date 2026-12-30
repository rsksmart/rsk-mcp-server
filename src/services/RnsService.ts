import { Interface, ZeroAddress, namehash } from "ethers";
import {
  createReadOnlyProvider,
  getNetworkLabel,
  type ReadOnlyProviderFactory,
} from "../utils/rpcProvider.js";

export const RNS_REGISTRY_MAINNET = "0xcb868aeabd31e2b66f74e9a55cf064abb31a4ad5";
export const RNS_REGISTRY_TESTNET = "0x7d284aaac6e925aad802a53c0c69efe3764597b8";

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

const REGISTRY_IFACE = new Interface([
  "function resolver(bytes32 node) view returns (address)",
]);

const FORWARD_RESOLVER_IFACE = new Interface([
  "function addr(bytes32 node) view returns (address)",
]);

const REVERSE_RESOLVER_IFACE = new Interface([
  "function name(bytes32 node) view returns (string)",
]);

export interface ResolveRnsParams {
  testnet: boolean;
  nameOrAddress: string;
  reverse?: boolean;
  rpcUrl?: string;
}

export interface ResolveRnsData {
  network: string;
  direction: "forward" | "reverse";
  query: string;
  found: boolean;
  domain?: string;
  address?: string;
  resolverAddress?: string;
  registryAddress: string;
  reason?: string;
}

export interface ResolveRnsResult {
  success: boolean;
  data?: ResolveRnsData;
  error?: string;
}

export function getRnsRegistryAddress(testnet: boolean): string {
  return testnet ? RNS_REGISTRY_TESTNET : RNS_REGISTRY_MAINNET;
}

export function normalizeRskDomain(input: string): string {
  const cleaned = input.trim().toLowerCase().replace(/\.+$/, "");
  if (!cleaned) {
    throw new Error("RNS domain name cannot be empty.");
  }
  if (cleaned.includes(" ") || cleaned.startsWith(".") || cleaned.includes("..")) {
    throw new Error(`Invalid RNS domain name: "${input}".`);
  }
  return cleaned.endsWith(".rsk") ? cleaned : `${cleaned}.rsk`;
}

export class RnsService {
  private readonly providerFactory: ReadOnlyProviderFactory;

  constructor(providerFactory: ReadOnlyProviderFactory = createReadOnlyProvider) {
    this.providerFactory = providerFactory;
  }

  public async resolveRns(params: ResolveRnsParams): Promise<ResolveRnsResult> {
    try {
      const rawInput = params.nameOrAddress.trim();
      if (!rawInput) {
        return {
          success: false,
          error: "nameOrAddress cannot be empty.",
        };
      }

      const isReverse =
        params.reverse === true ||
        (params.reverse === undefined && ADDRESS_REGEX.test(rawInput));

      const registryAddress = getRnsRegistryAddress(params.testnet);
      const network = getNetworkLabel(params.testnet);
      const provider = this.providerFactory({
        testnet: params.testnet,
        rpcUrl: params.rpcUrl,
      });

      if (isReverse) {
        if (!ADDRESS_REGEX.test(rawInput)) {
          return {
            success: false,
            error: `Invalid address for reverse RNS lookup: "${params.nameOrAddress}". Expected a 0x-prefixed 20-byte hex address.`,
          };
        }

        const normalizedAddress = rawInput.toLowerCase();
        const reverseDomain = `${normalizedAddress.slice(2)}.addr.reverse`;
        const node = namehash(reverseDomain);

        const resolverCalldata = REGISTRY_IFACE.encodeFunctionData("resolver", [node]);
        const resolverRaw = await provider.call({
          to: registryAddress,
          data: resolverCalldata,
        });

        const resolverDecoded = REGISTRY_IFACE.decodeFunctionResult("resolver", resolverRaw);
        const resolverAddress = String(resolverDecoded[0] ?? "");

        if (!resolverAddress || resolverAddress.toLowerCase() === ZeroAddress) {
          return {
            success: true,
            data: {
              network,
              direction: "reverse",
              query: normalizedAddress,
              found: false,
              address: normalizedAddress,
              registryAddress,
              reason: "No reverse RNS resolver configured for this address.",
            },
          };
        }

        const nameCalldata = REVERSE_RESOLVER_IFACE.encodeFunctionData("name", [node]);
        const nameRaw = await provider.call({
          to: resolverAddress.toLowerCase(),
          data: nameCalldata,
        });

        const nameDecoded = REVERSE_RESOLVER_IFACE.decodeFunctionResult("name", nameRaw);
        const resolvedName = String(nameDecoded[0] ?? "");

        if (!resolvedName || !resolvedName.trim()) {
          return {
            success: true,
            data: {
              network,
              direction: "reverse",
              query: normalizedAddress,
              found: false,
              address: normalizedAddress,
              resolverAddress: resolverAddress.toLowerCase(),
              registryAddress,
              reason: "Reverse resolver returned an empty domain name.",
            },
          };
        }

        return {
          success: true,
          data: {
            network,
            direction: "reverse",
            query: normalizedAddress,
            found: true,
            address: normalizedAddress,
            domain: resolvedName.trim(),
            resolverAddress: resolverAddress.toLowerCase(),
            registryAddress,
          },
        };
      }

      // Forward resolution
      const domain = normalizeRskDomain(rawInput);
      const node = namehash(domain);

      const resolverCalldata = REGISTRY_IFACE.encodeFunctionData("resolver", [node]);
      const resolverRaw = await provider.call({
        to: registryAddress,
        data: resolverCalldata,
      });

      const resolverDecoded = REGISTRY_IFACE.decodeFunctionResult("resolver", resolverRaw);
      const resolverAddress = String(resolverDecoded[0] ?? "");

      if (!resolverAddress || resolverAddress.toLowerCase() === ZeroAddress) {
        return {
          success: true,
          data: {
            network,
            direction: "forward",
            query: domain,
            found: false,
            domain,
            registryAddress,
            reason: `Domain "${domain}" is not registered or has no resolver configured.`,
          },
        };
      }

      const addrCalldata = FORWARD_RESOLVER_IFACE.encodeFunctionData("addr", [node]);
      const addrRaw = await provider.call({
        to: resolverAddress.toLowerCase(),
        data: addrCalldata,
      });

      const addrDecoded = FORWARD_RESOLVER_IFACE.decodeFunctionResult("addr", addrRaw);
      const resolvedAddress = String(addrDecoded[0] ?? "");

      if (!resolvedAddress || resolvedAddress.toLowerCase() === ZeroAddress) {
        return {
          success: true,
          data: {
            network,
            direction: "forward",
            query: domain,
            found: false,
            domain,
            resolverAddress: resolverAddress.toLowerCase(),
            registryAddress,
            reason: `Resolver for "${domain}" has no address record set.`,
          },
        };
      }

      return {
        success: true,
        data: {
          network,
          direction: "forward",
          query: domain,
          found: true,
          domain,
          address: resolvedAddress.toLowerCase(),
          resolverAddress: resolverAddress.toLowerCase(),
          registryAddress,
        },
      };
    } catch (error) {
      return {
        success: false,
        error: `Failed to resolve RNS: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
}
