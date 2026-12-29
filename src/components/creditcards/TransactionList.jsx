import React, { useId, useMemo, useState } from "react";
import {
  useCreditCards,
  currencyExact,
  needsOwner,
  ownerAmount,
  UNASSIGNED,
} from "../../context/CreditCardContext";
import {
  CLASSIFICATIONS,
  CLASSIFICATION_HELP,
  CLASSIFICATION_LABELS,
  EMI_CONVERSION,
  emiProgress,
  isCreditRow,
} from "../../utils/cardLedger";
import OwnerSheet from "./OwnerSheet";
import BulkOwnerSheet from "./BulkOwnerSheet";
import { Alert, ChevronDown, Pencil, Layers } from "../Icons";

/**
 * Transactions for the selected month, with filters.
 *
 * Wide enough and it is a table; otherwise the same rows render as cards. That
 * goes by the width of this list, not the screen: beside the dashboard sidebar
 * the list can be narrow on a laptop too. One dataset, two layouts — no
 * horizontal scrolling either way.
 */

// Charges amber, money coming back mint, EMI machinery violet.
const TYPE_HUE = {
  PURCHASE: "var(--color-iris)",
  EMI_CONVERSION: "var(--color-violet)",
  EMI_PRINCIPAL: "var(--color-violet)",
  EMI_INTEREST: "var(--color-amber)",
  INTEREST: "var(--color-amber)",
  PROCESSING_FEE: "var(--color-amber)",
  TAX: "var(--color-amber)",
  ANNUAL_FEE: "var(--color-amber)",
  FUEL_SURCHARGE: "var(--color-amber)",
  OTHER_CHARGE: "var(--color-amber)",
  REFUND_CREDIT: "var(--color-mint)",
  PAYMENT: "var(--color-mint)",
};

const ROLE_NOTE = {
  ORIGINAL_PURCHASE: "Converted to EMI — counted once, here",
  BOOKING: "Moves the purchase into an EMI plan",
  REVERSAL: "Bank reversing the purchase for EMI",
};

const TypeBadge = ({ txn }) => {
  const hue = TYPE_HUE[txn.classification] || "var(--color-mid)";
  return (
    <span
      className="badge"
      title={CLASSIFICATION_HELP[txn.classification]}
      style={{ color: hue, background: `color-mix(in srgb, ${hue} 13%, transparent)` }}
    >
      {CLASSIFICATION_LABELS[txn.classification] || txn.transactionType}
    </span>
  );
};

/** Credits shown as negative so a reversal never reads as a second charge. */
const Amount = ({ txn }) => {
  const credit = isCreditRow(txn);
  const excluded = txn.classification === EMI_CONVERSION;
  return (
    <span
      className={excluded ? "text-low line-through decoration-white/20" : credit ? "text-mint" : "text-hi"}
      title={excluded ? "Not counted as spending — part of an EMI conversion" : undefined}
    >
      {credit ? "−" : ""}
      {currencyExact(Math.abs(Number(txn.amount) || 0))}
    </span>
  );
};

const emiLabel = (txn) => {
  const progress = emiProgress(txn);
  return progress ? `${progress.number}/${progress.tenure}` : null;
};

const shortDate = (iso) => {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
};

const OwnerCell = ({ txn, onEdit }) => {
  // Payments and cashback belong to the card, not to a person. Showing them as
  // "Owner required" would pad the review queue with rows nobody can action.
  if (!txn.ownerId && !needsOwner(txn)) {
    return (
      <button
        type="button"
        onClick={() => onEdit(txn)}
        className="text-[12px] text-low transition-colors hover:text-mid"
        title="Not attributed to a person — assign one anyway if you want"
      >
        —
      </button>
    );
  }

  if (!txn.ownerId) {
    return (
      <button
        type="button"
        onClick={() => onEdit(txn)}
        className="badge border border-amber/35 bg-amber/12 px-2.5 py-1 text-amber"
      >
        <Alert className="h-3 w-3" />
        Owner required
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onEdit(txn)}
      className="badge border border-white/8 bg-white/5 px-2.5 py-1 text-hi"
      title={`Set from ${txn.ownerSource?.toLowerCase().replace(/_/g, " ")}`}
    >
      {txn.ownerName || "—"}
      <Pencil className="h-3 w-3 text-low" />
    </button>
  );
};

const TransactionList = ({ ownerFilter, onOwnerFilterChange, cardFilter, showCardColumn = true }) => {
  const { monthTransactions, cards, owners, cardsById } = useCreditCards();
  const cardLabel = (cardId) => cardsById[cardId]?.cardName || cardId;

  const [typeFilter, setTypeFilter] = useState("ALL");
  const [emiOnly, setEmiOnly] = useState(false);
  const [unassignedOnly, setUnassignedOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [localCard, setLocalCard] = useState("ALL");
  const [editing, setEditing] = useState(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const contentId = useId();

  // Picking a person elsewhere on the page filters this list, so open it —
  // otherwise that click would appear to do nothing.
  const [prevOwnerFilter, setPrevOwnerFilter] = useState(ownerFilter);
  if (ownerFilter !== prevOwnerFilter) {
    setPrevOwnerFilter(ownerFilter);
    if (ownerFilter) setExpanded(true);
  }

  const activeCard = cardFilter ?? (localCard === "ALL" ? null : localCard);

  // "Unassigned" means a row that wants an owner and hasn't got one. A payment
  // has no owner by design, so it is never unassigned — it would otherwise be
  // the only thing left when you filter for work to do.
  const isUnassigned = (txn) => needsOwner(txn) && !txn.ownerId;

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return monthTransactions
      .filter((txn) => {
        if (activeCard && txn.cardId !== activeCard) return false;
        if (typeFilter !== "ALL" && txn.classification !== typeFilter) return false;
        if (emiOnly && !txn.isEMI) return false;
        if (unassignedOnly && !isUnassigned(txn)) return false;
        if (ownerFilter === UNASSIGNED && !isUnassigned(txn)) return false;
        if (ownerFilter && ownerFilter !== UNASSIGNED && txn.ownerId !== ownerFilter) {
          return false;
        }
        if (term && !`${txn.description} ${txn.merchant}`.toLowerCase().includes(term)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => (b.transactionDate || "").localeCompare(a.transactionDate || ""));
  }, [monthTransactions, activeCard, typeFilter, emiOnly, unassignedOnly, ownerFilter, search]);

  // Counted within the card being viewed, so a statement page never advertises
  // work that belongs to a different card.
  const unassignedCount = monthTransactions.filter(
    (t) => (!activeCard || t.cardId === activeCard) && isUnassigned(t)
  ).length;
  // Same rule as every other total: refunds and credits net off, payments,
  // conversions and EMI principal add nothing.
  const shownTotal = rows.reduce((sum, t) => sum + ownerAmount(t), 0);

  const typesPresent = useMemo(() => {
    const present = new Set(monthTransactions.map((t) => t.classification));
    return CLASSIFICATIONS.filter((type) => present.has(type));
  }, [monthTransactions]);

  return (
    <section className="card card-hover overflow-hidden">
      {/* ---------- filter bar ----------
          Not sticky. On a phone it stacks to ~158px — nearly a third of the
          screen — and a pinned element paints over the list beneath it, so the
          top transactions were permanently hidden. It sits at the head of the
          list instead, where it can't cover anything. */}
      <div className={`px-4 pt-3 sm:px-6 sm:pt-5 ${expanded ? "pb-2.5" : "pb-3 sm:pb-5"}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            aria-controls={contentId}
            className="group flex min-w-0 items-center gap-2.5 text-left"
          >
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-low transition group-hover:text-hi ${
                expanded ? "" : "-rotate-90"
              }`}
            />
            <span className="min-w-0">
              <span className="eyebrow block">Transactions</span>
              <span className="tnum mt-0.5 block text-[11px] text-low">
                {rows.length} shown · {currencyExact(shownTotal)} spend
              </span>
            </span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {unassignedCount > 0 && (
              <button
                type="button"
                onClick={() => setBulkOpen(true)}
                className="chip"
                title="Assign one person to everything shown"
              >
                <Layers className="h-3.5 w-3.5" />
                Assign all
              </button>
            )}

            {unassignedCount > 0 && (
            <button
              type="button"
              onClick={() => {
                // From collapsed, "show" always means show.
                setUnassignedOnly(expanded ? !unassignedOnly : true);
                setExpanded(true);
              }}
              data-active={unassignedOnly && expanded}
              className="chip border-amber/35 bg-amber/12 text-amber data-[active=true]:border-amber data-[active=true]:bg-amber/20 data-[active=true]:text-amber"
            >
              <Alert className="h-3.5 w-3.5" />
              {unassignedOnly && expanded ? "Showing" : "Show"} unassigned ({unassignedCount})
            </button>
            )}
          </div>
        </div>
      </div>

      <div id={contentId} hidden={!expanded} className="@container">
        {/* Wraps onto as many rows as it needs. The previous horizontal
            scroller squeezed the search box and hid the type filter off-screen
            on a phone. */}
        <div className="flex flex-wrap gap-2 px-4 pb-3 sm:px-6">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search merchant"
            className="field h-10 w-full py-0 text-[13px] sm:h-9 sm:w-auto sm:min-w-[9rem] sm:flex-1"
          />

          {!cardFilter && cards.length > 1 && (
            <select
              value={localCard}
              onChange={(e) => setLocalCard(e.target.value)}
              className="field h-10 min-w-0 flex-1 py-0 text-[13px] sm:h-9 sm:w-auto sm:flex-none sm:shrink-0"
              aria-label="Filter by card"
            >
              <option value="ALL">All cards</option>
              {cards.map((card) => (
                <option key={card.id} value={card.id}>
                  {card.cardName}
                </option>
              ))}
            </select>
          )}

          <select
            value={ownerFilter || "ALL"}
            onChange={(e) =>
              onOwnerFilterChange(e.target.value === "ALL" ? null : e.target.value)
            }
            className="field h-10 min-w-0 flex-1 py-0 text-[13px] sm:h-9 sm:w-auto sm:flex-none sm:shrink-0"
            aria-label="Filter by person"
          >
            <option value="ALL">Everyone</option>
            {owners.map((owner) => (
              <option key={owner.ownerId} value={owner.ownerId}>
                {owner.name}
              </option>
            ))}
            <option value={UNASSIGNED}>Unassigned</option>
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="field h-10 min-w-0 flex-1 py-0 text-[13px] sm:h-9 sm:w-auto sm:flex-none sm:shrink-0"
            aria-label="Filter by type"
          >
            <option value="ALL">All types</option>
            {typesPresent.map((type) => (
              <option key={type} value={type}>
                {CLASSIFICATION_LABELS[type]}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setEmiOnly((v) => !v)}
            data-active={emiOnly}
            className="chip h-10 shrink-0 px-3.5 sm:h-auto sm:px-2.5"
          >
            <Layers className="h-3.5 w-3.5" />
            EMI only
          </button>
        </div>

      {rows.length === 0 ? (
        <p className="px-5 py-12 text-center text-[13px] text-low sm:px-6">
          No transactions match these filters.
        </p>
      ) : (
        <>
          {/* ---------- mobile: cards ---------- */}
          <ul className="space-y-2 px-4 pb-4 pt-3 @2xl:hidden">
            {rows.map((txn) => (
              <li key={txn.transactionId} className="well p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-hi">
                      {txn.description}
                    </p>
                    <p className="tnum mt-0.5 text-[11px] text-low">
                      {shortDate(txn.transactionDate)}
                      {showCardColumn && ` · ${cardLabel(txn.cardId)}`}
                    </p>
                  </div>
                  <p className="tnum shrink-0 text-[14px] font-medium">
                    <Amount txn={txn} />
                  </p>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <TypeBadge txn={txn} />
                  {emiLabel(txn) && (
                    <span className="badge bg-violet/12 text-violet">EMI {emiLabel(txn)}</span>
                  )}
                  {txn.emiLink && (
                    <span className="text-[11px] text-violet/80">{ROLE_NOTE[txn.emiLink.role]}</span>
                  )}
                  <span className="ml-auto">
                    <OwnerCell txn={txn} onEdit={setEditing} />
                  </span>
                </div>
              </li>
            ))}
          </ul>

          {/* ---------- desktop: table ---------- */}
          <div className="hidden @2xl:block">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-white/6 text-left">
                  {["Date", "Description", "Amount", "Type", "EMI", "Owner"].map((head) => (
                    <th
                      key={head}
                      className="eyebrow px-3 py-2.5 font-semibold first:pl-6 last:pr-6"
                    >
                      {head}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((txn) => (
                  <tr
                    key={txn.transactionId}
                    className="border-b border-white/4 transition-colors hover:bg-white/[0.025]"
                  >
                    <td className="tnum whitespace-nowrap px-3 py-2.5 pl-6 text-mid">
                      {shortDate(txn.transactionDate)}
                    </td>
                    {/* w-full + max-w-0: takes whatever the other columns leave and
                        truncates, so a long merchant can't push Owner off the edge. */}
                    <td className="w-full max-w-0 px-3 py-2.5">
                      <p className="truncate text-hi" title={txn.rawDescription}>
                        {txn.description}
                      </p>
                      {showCardColumn && (
                        <p className="truncate text-[11px] text-low">
                          {cardLabel(txn.cardId)}
                        </p>
                      )}
                    </td>
                    <td className="tnum whitespace-nowrap px-3 py-2.5 font-medium">
                      <Amount txn={txn} />
                    </td>
                    <td className="px-3 py-2.5">
                      <TypeBadge txn={txn} />
                      {txn.emiLink && (
                        <p className="mt-0.5 text-[11px] text-violet/80">{ROLE_NOTE[txn.emiLink.role]}</p>
                      )}
                    </td>
                    <td className="tnum whitespace-nowrap px-3 py-2.5 text-mid">
                      {emiLabel(txn) || (txn.isEMI ? "Yes" : "—")}
                    </td>
                    <td className="px-3 py-2.5 pr-6">
                      <OwnerCell txn={txn} onEdit={setEditing} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      </div>

      <OwnerSheet txn={editing} open={Boolean(editing)} onClose={() => setEditing(null)} />
      <BulkOwnerSheet
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        cardId={activeCard}
      />
    </section>
  );
};

export default TransactionList;
