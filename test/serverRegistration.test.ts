import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcpServer, configureMcpTools } from "../src/server-config.js";

const EXPECTED_EXISTING_TOOLS = [
  "start-interaction",
  "start-wallet-interaction",
  "list-pending-operations",
  "confirm-operation",
  "cancel-operation",
  "create-wallet",
  "check-balance",
  "use-wallet-from-creation",
  "check-transaction",
  "deploy-contract",
  "verify-contract",
  "read-contract",
  "transfer-tokens",
  "check-transaction-history",
  "issue-attestation",
  "verify-attestation",
  "revoke-attestation",
  "list-attestations",
  "create-schema",
  "attest-deployment",
  "attest-verification",
  "attest-transfer",
];

const EXPECTED_NEW_TOOLS = [
  "get-gas-info",
  "estimate-gas",
  "simulate-call",
  "resolve-rns",
  "get-bridge-state",
];

describe("MCP Server Tool Registration & Pending Operations Regression", () => {
  let client: Client;
  let server: ReturnType<typeof createMcpServer>;

  beforeAll(async () => {
    server = createMcpServer();
    configureMcpTools(server);

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "rsk-mcp-test-client", version: "1.0.0" });

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);
  });

  afterAll(async () => {
    await client.close();
    await server.close();
  });

  it("registers all 22 existing tools + 5 new read-only tools (27 total)", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);

    expect(names).toHaveLength(27);
    for (const toolName of [...EXPECTED_EXISTING_TOOLS, ...EXPECTED_NEW_TOOLS]) {
      expect(names).toContain(toolName);
    }
  });

  it("enqueues deploy-contract into pendingOperations when confirmAction !== true", async () => {
    const deployRes = await client.callTool({
      name: "deploy-contract",
      arguments: {
        testnet: true,
        abiContent: "[]",
        bytecodeContent: "0x6000",
        confirmAction: false,
      },
    });

    const text = (deployRes.content as Array<{ type: string; text: string }>)[0]?.text ?? "";
    expect(text).toContain("CRITICAL OPERATION PENDING");
    const opMatch = text.match(/op_[0-9]+_[a-z0-9]+/);
    expect(opMatch).not.toBeNull();
    const operationId = opMatch![0];

    const listRes = await client.callTool({
      name: "list-pending-operations",
      arguments: {},
    });
    const listText = (listRes.content as Array<{ type: string; text: string }>)[0]?.text ?? "";
    expect(listText).toContain(operationId);

    await client.callTool({
      name: "cancel-operation",
      arguments: { operationId },
    });
  });

  it("enqueues transfer-tokens into pendingOperations when confirmAction !== true", async () => {
    const transferRes = await client.callTool({
      name: "transfer-tokens",
      arguments: {
        testnet: true,
        toAddress: "0x1111111111111111111111111111111111111111",
        value: 0.001,
        confirmAction: false,
      },
    });

    const text = (transferRes.content as Array<{ type: string; text: string }>)[0]?.text ?? "";
    expect(text).toContain("CRITICAL OPERATION PENDING");
    const opMatch = text.match(/op_[0-9]+_[a-z0-9]+/);
    expect(opMatch).not.toBeNull();
    const operationId = opMatch![0];

    const listRes = await client.callTool({
      name: "list-pending-operations",
      arguments: {},
    });
    const listText = (listRes.content as Array<{ type: string; text: string }>)[0]?.text ?? "";
    expect(listText).toContain(operationId);

    await client.callTool({
      name: "cancel-operation",
      arguments: { operationId },
    });
  });

  it("rejects non-whitelisted bridge write methods via MCP schema validation", async () => {
    const res = await client.callTool({
      name: "get-bridge-state",
      arguments: {
        testnet: true,
        method: "registerBtcTransaction",
      },
    });

    expect(res.isError).toBe(true);
  });
});
