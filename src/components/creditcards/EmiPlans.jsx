import React, { useState } from "react";
import { useCreditCards, currency, currencyExact } from "../../context/CreditCardContext";
import InfoTip from "./InfoTip";
import OwnerSheet from "./OwnerSheet";
import { Alert, Layers, Pencil } from "../Icons";

/**
 * Every EMI plan the statements reveal, with what is and is not known.
 *
 * Values come only from statement rows. A figure the statements do not
 * establish is shown as "Unknown", never estimated.
 */

const UNKNOWN = <span className="text-low">Unknown</span>;
const money = (value) => (value == null ? UNKNOWN : currencyExact(value));
const shortDate = (iso) =>
  iso
    ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

const cleanName = (name) => (name || "").replace(/^[\s#*\-–.]+/, "").trim();

const STATUS = {
  ACTIVE: { label: "Active", hue: "var(--color-violet)" },
  NOT_SEEN: {
    label: "Not on latest statement",
    hue: "var(--color-amber)",
    help: "This plan was not on the card's latest statement up to the selected month. It may have been closed or foreclosed — check with the bank.",
  },
  COMPLETED: { label: "Completed", hue: "var(--color-mint)" },
};

const Row = ({ label, children, tip }) => (
  <div className="flex items-baseline justify-between gap-3 py-1 text-[12px]">
    <span className="flex items-center gap-1.5 text-low">
      {label}
      {tip && <InfoTip text={tip} align="left" />}
    </span>
    <span className="tnum text-right text-hi">{children}</span>
  </div>
);

const OwnerButton = ({ plan, ownersById, onEdit }) => {
  const nameOf = (id) => ownersById[id]?.name || "Unknown";
  if (plan.ownerIds.length === 0) {
    return (
      <button
        type="button"
        onClick={() => onEdit(plan)}
        className="badge border border-amber/35 bg-amber/12 px-2.5 py-1 text-amber"
      >
        <Alert className="h-3 w-3" />
        Set owner
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onEdit(plan)}
      className="badge border border-white/8 bg-white/5 px-2.5 py-1 text-hi"
      title={plan.ownerIds.map(nameOf).join(", ")}
    >
      {plan.ownerId
        ? nameOf(plan.ownerId)
        : plan.ownerIds.length === 1
          ? `Partly ${nameOf(plan.ownerIds[0])}`
          : "Mixed owners"}
      <Pencil className="h-3 w-3 text-low" />
    </button>
  );
};

const PlanCard = ({ plan, cardName, showCard, ownersById, onEditOwner }) => {
  const status = STATUS[plan.status];
  const progress = plan.tenure ? Math.min(plan.paid / plan.tenure, 1) : 0;
  return (
    <li className="well p-3.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[13px] font-medium text-hi">
            {cleanName(plan.merchant) || "EMI plan"}
          </p>
          <p className="tnum truncate text-[11px] text-low">
            {showCard && `${cardName} · `}
            Instalment {plan.paid} of {plan.tenure}
            {plan.remaining > 0 && ` · ${plan.remaining} left`}
          </p>
        </div>
        <span
          className="badge shrink-0"
          style={{ color: status.hue, background: `color-mix(in srgb, ${status.hue} 13%, transparent)` }}
          title={status.help}
        >
          {status.label}
        </span>
      </div>

      <div className="meter mt-2.5 h-1.5" aria-hidden="true">
        <div
          className="meter-fill"
          style={{ width: `${progress * 100}%`, background: "var(--color-violet)" }}
        />
      </div>

      <div className="mt-2.5 divide-y divide-white/5">
        <Row
          label="Owner"
          tip="Whose EMI this is. Setting it covers this plan's instalments, interest and fees in every month, including future statements."
        >
          <OwnerButton plan={plan} ownersById={ownersById} onEdit={onEditOwner} />
        </Row>
        <Row label="Original purchase">{money(plan.originalAmount)}</Row>
        <Row label="Converted on">{shortDate(plan.conversionDate) || UNKNOWN}</Row>
        <Row
          label="Monthly EMI"
          tip="Principal plus interest for one instalment, from the latest statement up to the selected month."
        >
          {money(plan.monthlyEmi)}
        </Row>
        <Row label="Principal part">{money(plan.principalComponent)}</Row>
        <Row label="Interest part">{money(plan.interestComponent)}</Row>
        <Row
          label="Remaining principal"
          tip="Original amount less the principal of every instalment billed up to the selected month. Unknown unless all of those instalments are on statements you have imported."
        >
          {money(plan.remainingPrincipal)}
        </Row>
        <Row
          label="Instalments still to pay"
          tip="Remaining instalments × the current monthly EMI. Future obligations — not payable now, and not counted as spending."
        >
          {plan.remaining === 0 ? currency(0) : money(plan.scheduledRemaining)}
        </Row>
        <Row label="Interest paid so far" tip="EMI interest on the statements you have imported, up to the selected month.">
          {currencyExact(plan.interestPaidTracked || 0)}
        </Row>
        <Row label="Processing fee">{money(plan.processingFees)}</Row>
        <Row
          label="GST on fees & interest"
          tip="Banks bill GST as one combined row for the whole statement, so it cannot be split per plan. It is counted in spending under GST / tax."
        >
          {UNKNOWN}
        </Row>
      </div>
    </li>
  );
};

const EmiPlans = ({ cardFilter = null }) => {
  const { emi, cardsById, ownersById } = useCreditCards();
  const [editing, setEditing] = useState(null);
  const [showCompleted, setShowCompleted] = useState(false);

  const plans = emi.plans.filter((p) => !cardFilter || p.cardId === cardFilter);
  const visible = plans.filter((p) => showCompleted || p.status !== "COMPLETED");
  const completedCount = plans.filter((p) => p.status === "COMPLETED").length;
  if (plans.length === 0) return null;

  return (
    <section className="card card-hover p-5 sm:p-6">
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="eyebrow flex items-center gap-1.5 text-violet">
          <Layers className="h-3.5 w-3.5" />
          EMI plans
          <InfoTip
            align="left"
            text="Built from the EMI rows on your statements up to the selected month. A plan's interest and fees count as spending; its principal does not, because the purchase was counted when it was made."
          />
        </p>
        {completedCount > 0 && (
          <button type="button" className="chip" onClick={() => setShowCompleted((v) => !v)}>
            {showCompleted ? "Hide" : "Show"} completed ({completedCount})
          </button>
        )}
      </div>

      {visible.length === 0 ? (
        <p className="py-4 text-center text-[12px] text-low">No active EMI plans.</p>
      ) : (
        <ul className="space-y-2.5">
          {visible.map((plan) => (
            <PlanCard
              key={plan.id}
              plan={plan}
              cardName={cardsById[plan.cardId]?.cardName || plan.cardId}
              showCard={!cardFilter}
              ownersById={ownersById}
              onEditOwner={setEditing}
            />
          ))}
        </ul>
      )}

      {emi.unlinkedLegs.some((t) => !cardFilter || t.cardId === cardFilter) && (
        <p className="mt-3 text-[11px] text-low">
          Some EMI rows could not be tied to a plan with certainty. They still count
          correctly in spending.
        </p>
      )}
      <p className="mt-3 text-[11px] text-low">
        A new plan appears once its first instalment is billed.
      </p>

      <OwnerSheet plan={editing} open={Boolean(editing)} onClose={() => setEditing(null)} />
    </section>
  );
};

export default EmiPlans;
