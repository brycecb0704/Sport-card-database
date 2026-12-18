#!/usr/bin/env python3
"""Regression checks for critical no-cost collection workflows.

These are structural checks, not substitutes for live Supabase/browser tests.
"""
from pathlib import Path

html = Path("index.html").read_text(encoding="utf-8")
pricing = Path("supabase/functions/refresh-card-price/index.ts").read_text(encoding="utf-8")
creation = Path("supabase/functions/create-identified-card/index.ts").read_text(encoding="utf-8")
identification = Path("supabase/functions/identify-card/index.ts").read_text(encoding="utf-8")
support = Path("assets/collector-support.js").read_text(encoding="utf-8")
moderation = Path("supabase/migrations/008_admin_review_requests.sql").read_text(encoding="utf-8")

checks = {
    "moon toggle removed": 'id="themeToggle"' not in html,
    "unified studio design integrated": 'href="assets/collector-studio.css?v=' in html and 'href="assets/collector-edition.css' not in html,
    "mobile access to all main screens": all("studioNavigate(\'"+x+"\')" in html for x in ("players","sets","leaderboard","community","forsale","sold","traded","admin")),
    "real collection dashboard": all(x in html for x in ("studioPriceCoverage","studioRecentCards","studioSportAllocation","getCurrentUserOwnershipSummary()")),
    "catalog and collection filters accessible": 'id="catalogFilterPanel"' in html and 'id="collectionFilterPanel"' in html,
    "support module loaded": 'src="assets/collector-support.js?v=' in html,
    "support sends requests to database": 'from("support_requests").insert(payload)' in support,
    "admin queue updates requests": 'from("support_requests").update(' in support,
    "admin verification is server-authorized": 'rpc("admin_review_card"' in support,
    "admin review protected by RLS": "alter table public.support_requests enable row level security" in moderation,
    "new catalog cards automatically queued": "trg_queue_new_catalog_card_review" in moderation,
    "verified badge displayed": "collector-verified-badge" in html,
    "Gemini instructed to identify variants": "Determine the parallel or variant yourself" in identification,
    "AI identification triggers price lookup": "void priceIdentifiedCatalogMatch(data)" in html,
    "AI identification exposes explicit shared-card action": 'onclick="createIdentifiedCard()"' in html,
    "shared creation uses authenticated edge function": 'functions.invoke("create-identified-card"' in html,
    "shared creation uses explicit add action without redundant dialog": 'onclick="createIdentifiedCard()"' in html and 'const confirmed = confirm("Add one copy of "' not in html,
    "new shared cards remain unverified": "verified:false" in creation,
    "new card identity has database uniqueness guard": "identity_key:identity" in creation,
    "new card backend verifies auth session": '"/auth/v1/user"' in creation,
    "new card creation has no daily count cap": "Daily new-card limit reached" not in creation and "recent.length>=20" not in creation,
    "price lookup does not reload whole catalog": "const refreshedPrice = result.data;\n    await loadDatabase();" not in html,
    "silent automatic price lookup supported": "forceRefresh = false,\n  silent = false" in html,
    "new card saves a first owned copy": "await saveIdentifiedOwnership(created,ownerId)" in html and "ignoreDuplicates:true" in html,
    "admin queue separate from feedback": 'byId("collectorHelpForm").hidden=true' in support and "data-approve-card" in support,
    "batch results distinguish errors and matches": all(x in html for x in ("Card details need correction","No reliable match","Request failed","priceBatchReport")),
    "raw pricing filters graded references": "titleIsGraded" in pricing and "isRaw" in pricing,
    "collection actions available": all('setOwnershipAction(\''+x+'\')' in html for x in ("Bought","Sold","Traded","Graded","For Sale")),
    "no duplicate async keyword": "async async function" not in html,
    "freshly bridged cards update lookup indexes": "supabaseCardByCatalogId.set(String(linked.card_id), linked)" in html,
    "dynamic card IDs encoded safely in click handlers": "onclick=\"openEditCard('\u0024{escapeHtml(card.card_id)}')\"" not in html and 'escapeHtml(JSON.stringify(String(card.card_id)))' in html,
    "Sheets bridge passes sport and set": "set_name: getSetName(catalogCard)" in html and "sport: catalogCard.sport" in html,
    "Sheets bridge persists shared relationships": "sport_id:sportId,card_set_id:setId" in creation,
    "concurrent bridge requests coalesced": "pendingCatalogBridges.has(key)" in html,
    "responsive mobile navigation": 'class="mobile-collector-nav"' in html and 'data-screen="collection"' in html,
    "collection grid/list controls": 'id="collectionGridView"' in html and 'id="collectionListView"' in html and 'function setCollectionView(view)' in html,
    "paginated Supabase reads": ".range(page * pageSize, (page + 1) * pageSize - 1)" in html,
    "price cache excludes failed or zero valuations": "Number(row.estimated_value) > 0" in pricing and "row.estimated_value !== null" in pricing,
    "CardPricer rejects conflicting reference marks": "referenceSpread <= 2" in pricing and "referenceValue > 0" in pricing,
    "pricing cache prefers reference evidence": "sourcePriority(b.source) - sourcePriority(a.source)" in pricing,
    "pricing validates authenticated caller": '"/auth/v1/user"' in pricing,
    "pricing refuses non UUID card IDs": 'A valid catalog card ID is required.' in pricing,
    "AI creation validates session user id": 'typeof user.id!=="string"' in creation,
    "AI set lookup scopes by year": '"&year=eq."+year+"&select=id,name,year,brand,series,sport_id' in creation,
    "AI exact set matching scopes brand and series": 'norm(row.brand)===norm(brand)' in creation and 'norm(row.series)===norm(series)' in creation,
    "AI duplicate matching scopes sport": 'String(c.sport_id)===String(sportId)' in creation,
    "AI bridge requires authenticated caller": '"/auth/v1/user"' in creation,
    "AI bridge keeps catalog rows unverified": 'source:"Google Sheets bridge",verified:false' in creation,
    "recent failed asking evidence takes precedence": "if (latestActive) return latestActive;" in html,
    "pricing bridges catalog slug to UUID": "resolvedPriceCardId = await resolveOwnershipCardId(cardId)" in html,
    "automatic pricing failure cooldown": "automaticPricingFailures" in html,
    "backend duplicate guard returns conflict": "possible_duplicates" in creation and "409" in creation,
}
failed = [label for label, ok in checks.items() if not ok]
for label, ok in checks.items():
    print(("PASS" if ok else "FAIL") + ": " + label)
if failed:
    raise SystemExit(1)
print("Structural regression checks passed.")
