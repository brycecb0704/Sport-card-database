# Restore baseline pricing and sync new catalog rows

The stable pricing engine is based on the December 10 commit 2f900f8f3d8c7a2bfd8c31da9f6d1255a7347d2b. The stricter later implementation is preserved on backup/pre-pricing-rollback-dec12. The active engine retains authenticated requests, CardPricer, eBay, positive cache validation, raw-card exclusions, two-consistent-listing threshold, and the documented Civale legacy classification fix. Missing identity can still prevent a reliable valuation, but no longer prevents provider searches. No SoldGraph or paid services are required.

## Spreadsheet write-back (one-time owner setup)

1. Confirm the Deploy catalog export Edge Function workflow is successful. The endpoint is https://nsctktkfwrxgerrjkqij.supabase.co/functions/v1/export-new-catalog-cards.
2. Generate a random secret of at least 32 characters. In Supabase Edge Functions > Secrets add CATALOG_SYNC_TOKEN. Keep the value private; this is a dedicated read-only export token, not the Supabase service role key.
3. Open Baseball Catalog > Extensions > Apps Script. Add a new script file and paste google-apps-script/catalog-sync.gs. Do not replace the existing ingestion code.
4. In Apps Script Project Settings > Script Properties, add CATALOG_SYNC_TOKEN with the same private secret and CATALOG_EXPORT_URL with the endpoint above.
5. Run syncNewCatalogCards and authorize the script. Verify new IDs appeared in the Cards tab. Run it again to check duplicate prevention.
6. Run installCatalogSyncTrigger once for scheduled 15-minute sync. It is optional; the sync can also be run manually.

The script appends missing AI-created baseball catalog entries only; it does not copy ownership, personal data or private photos. It skips blocked entries, preserves exact card IDs and existing rows, and labels exported records AI catalog export. This label is intentionally excluded from independent master-catalog trust. The Supabase catalog remains authoritative for subsequent corrections. The script does not update or delete existing Sheet rows or populate other sports' workbooks; those are later extensions. The new integration must be configured and tested by the spreadsheet owner before claiming live write-back.
