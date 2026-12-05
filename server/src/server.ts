import * as http from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { formatEther, parseEther, parseEventLogs, isAddress, type Address, type Hex } from "viem";
import {
  abi,
  chain,
  deployerAccount,
  deployment,
  EVENT_KINDS,
  match,
  NETWORK,
  oracleAccount,
  PORT,
  publicClient,
  READ_RPCS,
  walletFor,
  WRITE_RPCS,
  type MatchEventSpec,
  displayClock,
  eventAt,
  MATCH,
  MATCH_END,
  track,
} from "./config.js";
import { send, waitBlocksAfter, write } from "./tx.js";
import { Bots } from "./bots.js";
import { batchRead, bigJson, ChainFeed, parseCalls, type WireLog } from "./feed.js";

// ---- Replay state ---------------------------------------------------------------------

type FeedItem = MatchEventSpec & {
  team: "home" | "away";
  playerName: string;
  txHash?: Hex;
  ms?: number;
  sync?: boolean;
  dividend?: string; // MON
  snapshotBlock?: number;
  error?: string;
};

type Status = "pre" | "live" | "paused" | "ended";

const oracle = walletFor(oracleAccount);
const deployer = walletFor(deployerAccount);
const market = deployment.address;
const playersById = new Map(match.players.map((p) => [p.id, p]));

const state = {
  matchId: deployment.matchId,
  status: "pre" as Status,
  clock: 0, // game seconds
  speed: Number(process.env.SPEED || 30), // game seconds per real second
  score: { home: 0, away: 0 },
  feed: [] as FeedItem[],
  nextIndex: 0,
  busy: false,
  // Director: cruise at `cruise`, drop to SLOW just before each goal and hold it for the celebration.
  director: false,
  cruise: Number(process.env.SPEED || 30),
  slowmo: false,
  lastGoalAt: -1e9,
};
const SLOW = 2; // game seconds per real second during the build-up to a goal
const SLOW_BEFORE = 20; // game seconds before a goal (~10 s on screen)
const SLOW_AFTER = 12; // game seconds after it (~6 s on screen)

/** Speed the director wants right now. */
function direct() {
  if (!state.director) return;
  const next = match.events.slice(state.nextIndex).find((e) => e.kind === "Goal");
  const near = next !== undefined && eventAt(next) - state.clock <= SLOW_BEFORE;
  const after = state.clock - state.lastGoalAt < SLOW_AFTER;
  const slow = near || after;
  if (slow !== state.slowmo || state.speed !== (slow ? SLOW : state.cruise)) {
    state.slowmo = slow;
    state.speed = slow ? SLOW : state.cruise;
    broadcast();
  }
}

const bots = new Bots(Number(process.env.BOTS ?? (NETWORK === "localhost" ? 20 : 0)), () => state.status === "live");

async function chainStatus(id: number): Promise<number> {
  return Number(await publicClient.readContract({ address: market, abi, functionName: "matchStatus", args: [BigInt(id)] }));
}

async function locateCurrentMatch() {
  let id = deployment.matchId;
  while ((await chainStatus(id + 1)) !== 0) id++;
  state.matchId = id;
  const s = await chainStatus(id);
  state.status = s === 1 ? "pre" : s === 2 ? "paused" : "ended";
}

/** Registers any player of this replay the contract does not know yet (owner only). */
async function ensurePlayers() {
  const known = (await batchRead(match.players.map((p) => ({ functionName: "players", args: [BigInt(p.id)] })))) as [boolean, bigint, bigint][];
  const missing = match.players.filter((_, i) => !known[i][0]);
  if (!missing.length) return;
  const teamName = (p: (typeof match.players)[number]) => match[p.team].name;
  await write(deployer, {
    address: market,
    abi,
    functionName: "registerPlayers",
    args: [missing.map((p) => BigInt(p.id)), missing.map((p) => p.name), missing.map(teamName), missing.map((p) => p.pos)],
  });
  console.log(`registered ${missing.length} players for ${MATCH}`);
}

/** The current on-chain match must list this replay's players; otherwise open a new one. */
async function ensureMatchHasPlayers() {
  const ok = await publicClient.readContract({ address: market, abi, functionName: "inMatch", args: [BigInt(state.matchId), BigInt(match.players[0].id)] });
  if (!ok) {
    await newMatch();
    console.log(`opened match ${state.matchId} for ${MATCH}`);
  }
}

async function newMatch() {
  let id = state.matchId + 1;
  while ((await chainStatus(id)) !== 0) id++;
  await write(deployer, {
    address: market,
    abi,
    functionName: "createMatch",
    args: [BigInt(id), match.players.map((p) => BigInt(p.id))],
  });
  Object.assign(state, { matchId: id, status: "pre", clock: 0, score: { home: 0, away: 0 }, feed: [], nextIndex: 0, lastGoalAt: -1e9, slowmo: false });
  broadcast();
}

async function start() {
  if (state.status === "ended") await newMatch();
  if ((await chainStatus(state.matchId)) === 1) {
    await write(oracle, { address: market, abi, functionName: "setMatchStatus", args: [BigInt(state.matchId), 2] });
  }
  state.status = "live";
  broadcast();
}

async function postNext() {
  const spec = match.events[state.nextIndex];
  const player = playersById.get(spec.player)!;
  const item: FeedItem = { ...spec, team: player.team, playerName: player.name };
  state.nextIndex++;
  if (spec.kind === "Goal") {
    state.score[player.team]++;
    state.lastGoalAt = eventAt(spec);
  }
  if (spec.kind === "OwnGoal") state.score[player.team === "home" ? "away" : "home"]++;
  state.feed.unshift(item);
  broadcast({ type: "event", item });

  try {
    const sent = await write(oracle, {
      address: market,
      abi,
      functionName: "postEvent",
      args: [BigInt(state.matchId), BigInt(spec.player), EVENT_KINDS.indexOf(spec.kind), spec.minute],
    });
    const [log] = parseEventLogs({ abi, logs: sent.receipt.logs, eventName: "MatchEvent" }) as any[];
    Object.assign(item, {
      txHash: sent.receipt.transactionHash,
      ms: sent.ms,
      sync: sent.sync,
      dividend: log ? formatEther(log.args.dividend) : "0",
      snapshotBlock: log ? Number(log.args.snapshotBlock) : undefined,
    });
    console.log(`${spec.minute}' ${spec.kind.padEnd(10)} ${player.name.padEnd(14)} dividend ${item.dividend} MON  ${sent.ms} ms`);
  } catch (e: any) {
    item.error = e?.shortMessage || String(e);
    console.error(`postEvent failed: ${item.error}`);
  }
  broadcast({ type: "event-confirmed", item });
  bots.react(spec);
}

async function tick(dtSeconds: number) {
  if (state.status !== "live") return;
  direct();
  state.clock += dtSeconds * state.speed;
  if (!state.busy && state.nextIndex < match.events.length && eventAt(match.events[state.nextIndex]) <= state.clock) {
    state.busy = true;
    try {
      while (state.nextIndex < match.events.length && eventAt(match.events[state.nextIndex]) <= state.clock) {
        await postNext();
      }
    } finally {
      state.busy = false;
    }
  }
  if (!state.busy && state.nextIndex >= match.events.length && state.clock >= MATCH_END) {
    state.status = "ended";
    state.clock = MATCH_END;
    broadcast();
    try {
      await write(oracle, { address: market, abi, functionName: "setMatchStatus", args: [BigInt(state.matchId), 3] });
    } catch (e: any) {
      console.error(`end match failed: ${e?.shortMessage || e}`);
    }
  }
}

function skipToNextGoal(leadRealSeconds = 20) {
  const next = match.events.slice(state.nextIndex).find((e) => e.kind === "Goal");
  if (!next) return;
  // With the director on: a few seconds of cruising, then the slow build-up.
  const lead = state.director ? SLOW_BEFORE + 8 * state.cruise : leadRealSeconds * state.speed;
  state.clock = Math.max(state.clock, eventAt(next) - lead);
}

// ---- Faucet for the browser wallets ---------------------------------------------------

const funded = new Set<string>();
const FAUCET_AMOUNT = parseEther(process.env.FAUCET_AMOUNT || (NETWORK === "localhost" ? "20" : "0.5"));
let faucetQueue: Promise<unknown> = Promise.resolve();

const FAUCET_MAX = Number(process.env.FAUCET_MAX || (NETWORK === "localhost" ? 1000 : 60));

async function fund(address: Address) {
  const k = address.toLowerCase();
  if (funded.has(k)) throw new Error("Bu cüzdan zaten dolduruldu.");
  if (funded.size >= FAUCET_MAX) throw new Error("Demo musluğu doldu; ekipten MON iste.");
  funded.add(k);
  const job = faucetQueue.then(() => send(deployer, address, FAUCET_AMOUNT));
  faucetQueue = job.catch(() => undefined);
  try {
    const r = await job;
    await waitBlocksAfter(r);
    return { txHash: r.transactionHash, amount: formatEther(FAUCET_AMOUNT) };
  } catch (e) {
    funded.delete(k);
    throw e;
  }
}

// ---- HTTP + WebSocket -----------------------------------------------------------------

// Browser transactions go through this proxy: it uses the primary free RPC and moves on to the
// next one on 429, so phones in a crowded room are not each rate-limited on their own.
const RPC_METHODS = new Set([
  "eth_chainId",
  "eth_blockNumber",
  "eth_getBlockByNumber",
  "eth_getTransactionCount",
  "eth_estimateGas",
  "eth_gasPrice",
  "eth_maxPriorityFeePerGas",
  "eth_feeHistory",
  "eth_call",
  "eth_getBalance",
  "eth_getTransactionReceipt",
  "eth_sendRawTransaction",
  "eth_sendRawTransactionSync",
]);

async function proxyRpc(body: any): Promise<unknown> {
  const calls = Array.isArray(body) ? body : [body];
  if (!calls.length || calls.length > 20 || calls.some((c) => !RPC_METHODS.has(c?.method))) {
    return { jsonrpc: "2.0", id: calls[0]?.id ?? null, error: { code: -32601, message: "method not allowed" } };
  }
  const sending = calls.some((c) => String(c.method).startsWith("eth_sendRaw"));
  const upstreams = sending ? WRITE_RPCS : READ_RPCS;
  let last: unknown;
  for (let i = 0; i < upstreams.length; i++) {
    // Primary first, next only on 429/5xx: hopping between RPCs could return a stale nonce.
    const url = upstreams[i];
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      if (r.status === 429 || r.status >= 500) {
        last = { status: r.status };
        continue;
      }
      return await r.json();
    } catch (e) {
      last = e;
    }
  }
  return { jsonrpc: "2.0", id: calls[0]?.id ?? null, error: { code: -32005, message: `all RPCs busy (${String((last as any)?.status ?? last)})` } };
}

const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "";

const READABLE = new Set(["players", "balanceOf", "balanceAt", "claimable", "prizePool", "buyQuote", "sellQuote", "spotPrice"]);

const feed = new ChainFeed((logs: WireLog[], block: bigint) => {
  const msg = JSON.stringify({ type: "logs", logs, block: String(block) });
  for (const ws of sockets) if (ws.readyState === WebSocket.OPEN) ws.send(msg);
});

function snapshot() {
  const { busy, nextIndex, ...rest } = state;
  return {
    ...rest,
    minute: Math.floor(displayClock(state.clock) / 60),
    second: Math.floor(displayClock(state.clock) % 60),
    nextEventMinute: match.events[nextIndex]?.minute ?? null,
    network: NETWORK,
  };
}

const sockets = new Set<WebSocket>();
function broadcast(extra?: object) {
  const msg = JSON.stringify({ type: "state", state: snapshot() });
  for (const ws of sockets) if (ws.readyState === WebSocket.OPEN) ws.send(msg);
  if (extra) {
    const m2 = JSON.stringify(extra);
    for (const ws of sockets) if (ws.readyState === WebSocket.OPEN) ws.send(m2);
  }
}

function publicConfig() {
  return {
    network: NETWORK,
    chainId: chain.id,
    chainName: chain.name,
    rpcUrl: NETWORK === "localhost" ? "http://127.0.0.1:8545" : process.env.PUBLIC_RPC_URL || "https://testnet-rpc.monad.xyz",
    explorer: NETWORK === "localhost" ? null : "https://testnet.monadscan.com",
    address: market,
    startBlock: deployment.startBlock,
    match,
    abi,
    bots: bots.addresses(),
    oracle: oracleAccount.address,
    snapshotDelay: 25,
    hasTrack: Boolean(track),
    adminLocked: Boolean(ADMIN_TOKEN),
  };
}

async function readBody(req: http.IncomingMessage): Promise<any> {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "content-type, x-admin-token");
  if (req.method === "OPTIONS") return res.end();
  const reply = (code: number, body: unknown) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  try {
    const url = (req.url || "/").replace(/^\/api/, "");
    if (req.method === "GET" && url === "/config") return reply(200, publicConfig());
    if (req.method === "GET" && url === "/state") return reply(200, snapshot());
    if (req.method === "GET" && url === "/track") {
      if (!track) return reply(404, { error: "no track" });
      res.writeHead(200, { "content-type": "application/json", "cache-control": "public, max-age=3600" });
      return res.end(track);
    }
    if (req.method === "GET" && (url === "/" || url === "/health")) return reply(200, { ok: true, network: NETWORK, market });
    if (req.method === "POST" && url === "/rpc") return reply(200, await proxyRpc(await readBody(req)));
    if (req.method === "POST" && url === "/read") {
      const calls = parseCalls(await readBody(req));
      if (calls.some((c) => !READABLE.has(c.functionName))) return reply(400, { error: "not allowed" });
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(bigJson(await batchRead(calls)));
    }
    if (req.method === "GET" && url.startsWith("/balance/")) {
      const address = url.slice("/balance/".length);
      if (!isAddress(address)) return reply(400, { error: "Geçersiz adres" });
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(bigJson({ balance: await publicClient.getBalance({ address }), block: feed.latest }));
    }
    if (req.method === "POST" && url === "/fund") {
      const { address } = await readBody(req);
      if (!isAddress(address)) return reply(400, { error: "Geçersiz adres" });
      return reply(200, await fund(address));
    }
    if (req.method === "POST" && url === "/control") {
      if (ADMIN_TOKEN && req.headers["x-admin-token"] !== ADMIN_TOKEN) return reply(401, { error: "Yönetici şifresi yanlış" });
      const { action, value } = await readBody(req);
      if (action === "start") await start();
      else if (action === "pause" && state.status === "live") state.status = "paused";
      else if (action === "resume" && state.status === "paused") state.status = "live";
      else if (action === "speed" && Number(value) > 0) {
        state.cruise = Number(value);
        if (!state.slowmo) state.speed = state.cruise;
      } else if (action === "director") {
        state.director = Boolean(value);
        if (!state.director) Object.assign(state, { slowmo: false, speed: state.cruise });
      } else if (action === "prepare") {
        // One click before the talk: fresh match, bots on, cruise 30x, director on.
        await newMatch();
        bots.setEnabled(true);
        Object.assign(state, { director: true, cruise: 30, speed: 30, slowmo: false });
      }
      else if (action === "skip") skipToNextGoal(Number(value) || 20);
      else if (action === "new") await newMatch();
      else if (action === "bots") bots.setEnabled(Boolean(value));
      else return reply(400, { error: `Bilinmeyen komut: ${action}` });
      broadcast();
      return reply(200, snapshot());
    }
    reply(404, { error: "not found" });
  } catch (e: any) {
    reply(500, { error: e?.shortMessage || e?.message || String(e) });
  }
});

const wss = new WebSocketServer({ server, path: "/ws" });
wss.on("connection", (ws) => {
  sockets.add(ws);
  ws.send(JSON.stringify({ type: "state", state: snapshot() }));
  ws.send(JSON.stringify({ type: "logs", logs: feed.backlog(), block: String(feed.latest) }));
  ws.on("close", () => sockets.delete(ws));
});

async function main() {
  await locateCurrentMatch();
  await ensurePlayers();
  await ensureMatchHasPlayers();
  await feed.start();
  await bots.init();
  server.listen(PORT, () => {
    console.log(`Tribün server on http://localhost:${PORT}  (${NETWORK}, market ${market}, match ${state.matchId})`);
  });
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    const dt = (now - last) / 1000;
    last = now;
    void tick(dt);
  }, 100);
  setInterval(() => broadcast(), 500);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
