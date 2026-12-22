// Runtime validation (Valibot) for every client → server WebSocket message and every HTTP request body.
// Shapes are checked here; semantic rules (name rules, term rules, palette, pool size) live in names.ts/terms.ts
// and in the RoomDO. Unknown object keys are stripped (v.object), unknown message types are rejected.
import * as v from "valibot";
import type {
  AdminKickRequest,
  AdminLoginRequest,
  AdminMergeRequest,
  AdminTermCreate,
  AdminTermPatch,
  CreateRoomRequest,
  GlobalDefaults,
  JoinRequest,
} from "./api";
import { TERM_CATEGORIES, type TermCategory } from "./data/default-terms.de";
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

// ---------- hall / admin (src/shared/api.ts, "Hall" block) ----------

/** Bounds of GlobalDefaults (admin settings). */
export const GLOBAL_DEFAULT_BOUNDS = {
  maxPlayers: { min: 2, max: 100 },
  roomTtlHours: { min: 1, max: 168 },
  minPlayersForLeaderboard: { min: 1, max: 10 },
} as const;

const TermCategorySchema = v.picklist(TERM_CATEGORIES.map((c) => c.id) as [TermCategory, ...TermCategory[]]);
const LeaderboardKey = v.pipe(v.string(), v.minLength(1), v.maxLength(128));
const b = GLOBAL_DEFAULT_BOUNDS;

export const AdminLoginRequestSchema = v.object({ password: v.pipe(v.string(), v.maxLength(256)) });
export const AdminKickRequestSchema = v.object({ playerId: Id });
export const AdminTermCreateSchema = v.object({ text: RawText, category: TermCategorySchema });
export const AdminTermPatchSchema = v.object({
  text: v.optional(RawText),
  category: v.optional(TermCategorySchema),
  enabled: v.optional(v.boolean()),
});
export const GlobalDefaultsPatchSchema = v.object({
  cardSize: v.optional(CardSizeSchema),
  freeCenter: v.optional(v.boolean()),
  maxPlayers: v.optional(int(b.maxPlayers.min, b.maxPlayers.max)),
  roomTtlHours: v.optional(int(b.roomTtlHours.min, b.roomTtlHours.max)),
  minPlayersForLeaderboard: v.optional(int(b.minPlayersForLeaderboard.min, b.minPlayersForLeaderboard.max)),
});
export const AdminMergeRequestSchema = v.object({ from: LeaderboardKey, into: LeaderboardKey });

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
  Expect<Extends<v.InferOutput<typeof AdminLoginRequestSchema>, AdminLoginRequest>>,
  Expect<Extends<v.InferOutput<typeof AdminKickRequestSchema>, AdminKickRequest>>,
  Expect<Extends<v.InferOutput<typeof AdminTermCreateSchema>, AdminTermCreate>>,
  Expect<Extends<AdminTermCreate, v.InferInput<typeof AdminTermCreateSchema>>>,
  Expect<Extends<v.InferOutput<typeof AdminTermPatchSchema>, AdminTermPatch>>,
  Expect<Extends<AdminTermPatch, v.InferInput<typeof AdminTermPatchSchema>>>,
  Expect<Extends<v.InferOutput<typeof GlobalDefaultsPatchSchema>, Partial<GlobalDefaults>>>,
  Expect<Extends<Partial<GlobalDefaults>, v.InferInput<typeof GlobalDefaultsPatchSchema>>>,
  Expect<Extends<v.InferOutput<typeof AdminMergeRequestSchema>, AdminMergeRequest>>,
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

export const parseAdminLogin = (input: unknown) =>
  parseWith(AdminLoginRequestSchema as v.GenericSchema<unknown, AdminLoginRequest>, input);
export const parseAdminKick = (input: unknown) =>
  parseWith(AdminKickRequestSchema as v.GenericSchema<unknown, AdminKickRequest>, input);
export const parseAdminTermCreate = (input: unknown) =>
  parseWith(AdminTermCreateSchema as v.GenericSchema<unknown, AdminTermCreate>, input);
export const parseAdminTermPatch = (input: unknown) =>
  parseWith(AdminTermPatchSchema as v.GenericSchema<unknown, AdminTermPatch>, input);
export const parseGlobalDefaultsPatch = (input: unknown) =>
  parseWith(GlobalDefaultsPatchSchema as v.GenericSchema<unknown, Partial<GlobalDefaults>>, input);
export const parseAdminMerge = (input: unknown) =>
  parseWith(AdminMergeRequestSchema as v.GenericSchema<unknown, AdminMergeRequest>, input);
