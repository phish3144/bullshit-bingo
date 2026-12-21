// Runtime validation (Valibot) for every client → server WebSocket message and every HTTP request body.
// Shapes are checked here; semantic rules (name rules, term rules, palette, pool size) live in names.ts/terms.ts
// and in the RoomDO. Unknown object keys are stripped (v.object), unknown message types are rejected.
import * as v from "valibot";
import type { CreateRoomRequest, JoinRequest } from "./api";
import type { ClientMessage } from "./protocol";

// Raw string limits are generous: the semantic checks (graphemes after normalisation) are stricter.
const RAW_TEXT_MAX = 200;
const ID_MAX = 32;

const Cid = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
const int = (min: number, max: number) => v.pipe(v.number(), v.integer(), v.minValue(min), v.maxValue(max));
const RoundNo = int(1, 1_000_000);
const CellIndex = int(0, 24);
const CardSizeSchema = v.picklist([3, 4, 5]);
const MaxPlayers = int(2, 100);
const Id = v.pipe(v.string(), v.minLength(1), v.maxLength(ID_MAX));
const RawText = v.pipe(v.string(), v.maxLength(RAW_TEXT_MAX));
const Color = v.pipe(v.string(), v.maxLength(8));
const Emoji = v.pipe(v.string(), v.maxLength(16));
const Token = v.pipe(v.string(), v.minLength(1), v.maxLength(128));

export const HelloSchema = v.object({ t: v.literal("hello"), v: v.pipe(v.number(), v.integer()), token: Token });

export const ClientMessageSchema = v.variant("t", [
  HelloSchema,
  v.object({ t: v.literal("mark"), cid: Cid, round: RoundNo, cell: CellIndex }),
  v.object({ t: v.literal("unmark"), cid: Cid, round: RoundNo, cell: CellIndex }),
  v.object({ t: v.literal("rename"), cid: Cid, name: RawText }),
  v.object({ t: v.literal("avatar"), cid: Cid, color: Color, emoji: v.optional(v.nullable(Emoji), null) }),
  v.object({ t: v.literal("resync") }),
  v.object({ t: v.literal("leave") }),
  v.object({ t: v.literal("host:start"), cid: Cid }),
  v.object({
    t: v.literal("host:newRound"),
    cid: Cid,
    settings: v.optional(v.object({ cardSize: v.optional(CardSizeSchema), freeCenter: v.optional(v.boolean()) })),
  }),
  v.object({
    t: v.literal("host:terms"),
    cid: Cid,
    add: v.optional(v.pipe(v.array(RawText), v.maxLength(200)), []),
    disable: v.optional(v.pipe(v.array(Id), v.maxLength(300)), []),
    enable: v.optional(v.pipe(v.array(Id), v.maxLength(300)), []),
  }),
  v.object({
    t: v.literal("host:settings"),
    cid: Cid,
    title: v.optional(v.nullable(RawText)),
    cardSize: v.optional(CardSizeSchema),
    freeCenter: v.optional(v.boolean()),
    maxPlayers: v.optional(MaxPlayers),
  }),
  v.object({ t: v.literal("host:kick"), cid: Cid, playerId: Id }),
  v.object({ t: v.literal("host:transfer"), cid: Cid, playerId: Id }),
  v.object({ t: v.literal("host:close"), cid: Cid }),
]);

export const CreateRoomRequestSchema = v.object({
  host: v.object({
    name: RawText,
    color: v.optional(Color),
    emoji: v.optional(v.nullable(Emoji)),
  }),
  settings: v.object({
    title: v.optional(v.nullable(RawText)),
    cardSize: CardSizeSchema,
    freeCenter: v.boolean(),
    maxPlayers: v.optional(MaxPlayers),
  }),
  terms: v.object({
    disabledDefaults: v.pipe(v.array(Id), v.maxLength(300)),
    custom: v.pipe(v.array(RawText), v.maxLength(300)),
  }),
});

export const JoinRequestSchema = v.object({
  name: RawText,
  color: v.optional(Color),
  emoji: v.optional(v.nullable(Emoji)),
});

// ---------- compile-time checks: schemas ⇔ contract types ----------

type Expect<T extends true> = T;
type Extends<A, B> = [A] extends [B] ? true : false;
export type SchemaContractChecks = [
  Expect<Extends<v.InferOutput<typeof ClientMessageSchema>, ClientMessage>>,
  Expect<Extends<ClientMessage, v.InferInput<typeof ClientMessageSchema>>>,
  Expect<Extends<v.InferOutput<typeof CreateRoomRequestSchema>, CreateRoomRequest>>,
  Expect<Extends<CreateRoomRequest, v.InferInput<typeof CreateRoomRequestSchema>>>,
  Expect<Extends<v.InferOutput<typeof JoinRequestSchema>, JoinRequest>>,
  Expect<Extends<JoinRequest, v.InferInput<typeof JoinRequestSchema>>>,
];

// ---------- helpers ----------

export type ParseResult<T> = { ok: true; value: T } | { ok: false; path: string };

function parseWith<T>(schema: v.GenericSchema<unknown, T>, input: unknown): ParseResult<T> {
  const res = v.safeParse(schema, input);
  if (res.success) return { ok: true, value: res.output };
  const issue = res.issues[0];
  const path = issue?.path?.map((p) => String(p.key)).join(".") ?? "";
  return { ok: false, path };
}

export function parseClientMessage(input: unknown): ParseResult<ClientMessage> {
  return parseWith(ClientMessageSchema as v.GenericSchema<unknown, ClientMessage>, input);
}

export function parseCreateRoomRequest(input: unknown): ParseResult<CreateRoomRequest> {
  return parseWith(CreateRoomRequestSchema as v.GenericSchema<unknown, CreateRoomRequest>, input);
}

export function parseJoinRequest(input: unknown): ParseResult<JoinRequest> {
  return parseWith(JoinRequestSchema as v.GenericSchema<unknown, JoinRequest>, input);
}
