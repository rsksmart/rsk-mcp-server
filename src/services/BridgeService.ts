import { Interface } from "ethers";
import {
  createReadOnlyProvider,
  getNetworkLabel,
  serializeJsonSafe,
  type ReadOnlyProviderFactory,
} from "../utils/rpcProvider.js";

export const POWPEG_BRIDGE_ADDRESS = "0x0000000000000000000000000000000001000006";

export const BRIDGE_READ_ONLY_METHODS = [
  "getFederationAddress",
  "getMinimumLockTxValue",
  "getLockingCap",
  "getBtcBlockchainBestChainHeight",
  "getFeePerKb",
  "getEstimatedFeesForNextPegOutEvent",
  "getQueuedPegoutsCount",
] as const;

export type BridgeReadOnlyMethod = (typeof BRIDGE_READ_ONLY_METHODS)[number];

const BRIDGE_METHOD_SET = new Set<string>(BRIDGE_READ_ONLY_METHODS);

const BRIDGE_READ_ONLY_ABI = [
  "function getFederationAddress() view returns (string)",
  "function getMinimumLockTxValue() view returns (int256)",
  "function getLockingCap() view returns (int256)",
  "function getBtcBlockchainBestChainHeight() view returns (int256)",
  "function getFeePerKb() view returns (int256)",
  "function getEstimatedFeesForNextPegOutEvent() view returns (uint256)",
  "function getQueuedPegoutsCount() view returns (uint256)",
];

const BRIDGE_IFACE = new Interface(BRIDGE_READ_ONLY_ABI);

export interface BridgeStateParams {
  testnet: boolean;
  method?: string;
  rpcUrl?: string;
}

export interface BridgeSingleMethodData {
  network: string;
  bridgeAddress: string;
  mode: "single";
  method: BridgeReadOnlyMethod;
  result: string;
}

export interface BridgeSnapshotData {
  network: string;
  bridgeAddress: string;
  mode: "snapshot";
  snapshot: {
    federationAddress: string;
    minimumLockTxValue: string;
    lockingCap: string;
    btcBlockchainBestChainHeight: string;
    feePerKb: string;
    queuedPegoutsCount: string;
  };
}

export type BridgeStateData = BridgeSingleMethodData | BridgeSnapshotData;

export interface BridgeStateResult {
  success: boolean;
  data?: BridgeStateData;
  error?: string;
}

export function isAllowedBridgeReadMethod(method: string): method is BridgeReadOnlyMethod {
  return BRIDGE_METHOD_SET.has(method);
}

export class BridgeService {
  private readonly providerFactory: ReadOnlyProviderFactory;

  constructor(providerFactory: ReadOnlyProviderFactory = createReadOnlyProvider) {
    this.providerFactory = providerFactory;
  }

  private async callBridgeMethod(
    provider: ReturnType<ReadOnlyProviderFactory>,
    method: BridgeReadOnlyMethod
  ): Promise<string> {
    const calldata = BRIDGE_IFACE.encodeFunctionData(method, []);
    const raw = await provider.call({
      to: POWPEG_BRIDGE_ADDRESS,
      data: calldata,
    });
    const decoded = BRIDGE_IFACE.decodeFunctionResult(method, raw);
    const safe = serializeJsonSafe(decoded[0]);
    return String(safe);
  }

  public async getBridgeState(params: BridgeStateParams): Promise<BridgeStateResult> {
    try {
      const network = getNetworkLabel(params.testnet);

      if (params.method !== undefined) {
        const trimmedMethod = params.method.trim();
        if (!isAllowedBridgeReadMethod(trimmedMethod)) {
          return {
            success: false,
            error: `Bridge method "${params.method}" is not allowed. Only read-only whitelisted methods are permitted: ${BRIDGE_READ_ONLY_METHODS.join(", ")}. State-mutating methods (such as registerBtcTransaction, registerBtcCoinbaseTransaction, receiveHeader) are strictly blocked.`,
          };
        }

        const provider = this.providerFactory({
          testnet: params.testnet,
          rpcUrl: params.rpcUrl,
        });

        const result = await this.callBridgeMethod(provider, trimmedMethod);
        return {
          success: true,
          data: {
            network,
            bridgeAddress: POWPEG_BRIDGE_ADDRESS,
            mode: "single",
            method: trimmedMethod,
            result,
          },
        };
      }

      const provider = this.providerFactory({
        testnet: params.testnet,
        rpcUrl: params.rpcUrl,
      });

      const [
        federationAddress,
        minimumLockTxValue,
        lockingCap,
        btcBlockchainBestChainHeight,
        feePerKb,
        queuedPegoutsCount,
      ] = await Promise.all([
        this.callBridgeMethod(provider, "getFederationAddress"),
        this.callBridgeMethod(provider, "getMinimumLockTxValue"),
        this.callBridgeMethod(provider, "getLockingCap"),
        this.callBridgeMethod(provider, "getBtcBlockchainBestChainHeight"),
        this.callBridgeMethod(provider, "getFeePerKb"),
        this.callBridgeMethod(provider, "getQueuedPegoutsCount"),
      ]);

      return {
        success: true,
        data: {
          network,
          bridgeAddress: POWPEG_BRIDGE_ADDRESS,
          mode: "snapshot",
          snapshot: {
            federationAddress,
            minimumLockTxValue,
            lockingCap,
            btcBlockchainBestChainHeight,
            feePerKb,
            queuedPegoutsCount,
          },
        },
      };
    } catch (error) {
      return {
        success: false,
        error: `Failed to query PowPeg Bridge state: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
}
