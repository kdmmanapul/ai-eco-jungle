-- Hand-written: Drizzle cannot express triggers.
-- Invariant 1 of documentation/architecture/data-model.md: the Seeds ledger is append-only. A mistake is corrected
-- with a new, opposite row. These triggers refuse every other kind of change, whoever asks.
CREATE FUNCTION "ledger_entries_reject_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'ledger_entries is append-only: % is not allowed', TG_OP
		USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "ledger_entries_append_only"
	BEFORE UPDATE OR DELETE ON "ledger_entries"
	FOR EACH ROW EXECUTE FUNCTION "ledger_entries_reject_change"();
--> statement-breakpoint
CREATE TRIGGER "ledger_entries_no_truncate"
	BEFORE TRUNCATE ON "ledger_entries"
	FOR EACH STATEMENT EXECUTE FUNCTION "ledger_entries_reject_change"();
