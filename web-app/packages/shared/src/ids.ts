// Branded ids, so one kind cannot be passed where another is expected.
// Entities inside the simulation are numbered (whole numbers, never reused within a season); accounts and markets get string ids from the database.

declare const brand: unique symbol;
type Brand<T, B extends string> = T & { readonly [brand]: B };

export type EntityId = Brand<number, "EntityId">;
export type CreatureId = Brand<number, "CreatureId">;
export type UserId = Brand<string, "UserId">;
export type MarketId = Brand<string, "MarketId">;

// Each cast below is safe because it only attaches a compile-time label; the value is unchanged.
export const asEntityId = (n: number): EntityId => n as EntityId;
export const asCreatureId = (n: number): CreatureId => n as CreatureId;
export const asUserId = (s: string): UserId => s as UserId;
export const asMarketId = (s: string): MarketId => s as MarketId;
