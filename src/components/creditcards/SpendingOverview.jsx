import React from "react";
import { useCreditCards, currency } from "../../context/CreditCardContext";
import AnimatedNumber from "../AnimatedNumber";
import InfoTip from "./InfoTip";
import { Alert, Receipt } from "../Icons";

/**
 * "How much did I actually spend?" on the selected month's statements.
 *
 * Purchases, less refunds and credits, plus the cost of credit (interest, fees,
 * GST). Card payments, EMI conversions and EMI principal are not spending, so
 * they are absent — and said to be absent, so the number is not a mystery.
 */

const SPENDING_HELP =
  "Purchases, less refunds and credits, plus interest, fees and GST. Not included: payments to the card, EMI conversions (the purchase was already counted once) and EMI principal repayments.";
const COST_HELP =
  "What borrowing on the cards cost you: EMI and card interest, processing and annual fees, other charges and GST on them.";

const Part = ({ label, value, hue = "var(--color-hi)", sign = "" }) => (
  <div className="min-w-0">
    <p className="truncate text-[11px] text-low">{label}</p>
    <p className="tnum text-[14px] font-medium" style={{ color: hue }}>
      {sign}
      {currency(value)}
    </p>
  </div>
);

export const SpendingBreakdown = ({ spending }) => (
  <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 sm:grid-cols-5">
    <Part label="Purchases" value={spending.purchases} />
    <Part label="Refunds & credits" value={spending.refunds} hue="var(--color-mint)" sign="−" />
    <Part label="Interest" value={spending.interest} hue="var(--color-amber)" />
    <Part label="Fees & charges" value={spending.fees} hue="var(--color-amber)" />
    <Part label="GST / tax" value={spending.taxes} hue="var(--color-amber)" />
  </div>
);

const SpendingOverview = ({ onReviewUnassigned }) => {
  const { totals } = useCreditCards();
  const hasUnassigned = totals.unassignedCount > 0;

  return (
    <section className="card card-hover p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="eyebrow flex items-center gap-1.5">
            <Receipt className="h-3.5 w-3.5" />
            Actual spending
            <InfoTip text={SPENDING_HELP} align="left" />
          </p>
          <p className="display mt-2 text-[2rem] text-hi sm:text-[2.4rem]">
            <AnimatedNumber value={totals.total} format={currency} />
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 text-[12px] text-amber">
            {currency(totals.costOfCredit)} of it is the cost of credit
            <InfoTip text={COST_HELP} align="left" />
          </p>
        </div>

        <button
          type="button"
          onClick={onReviewUnassigned}
          disabled={!hasUnassigned}
          className="well p-3.5 text-left transition-colors duration-200 disabled:opacity-70"
          style={
            hasUnassigned
              ? {
                  background: "color-mix(in srgb, var(--color-amber) 12%, transparent)",
                  borderColor: "color-mix(in srgb, var(--color-amber) 32%, transparent)",
                }
              : undefined
          }
        >
          <div className="flex items-center gap-1.5 text-amber">
            <Alert className="h-3.5 w-3.5" />
            <span className="eyebrow text-amber/90">Unassigned</span>
          </div>
          <p className="tnum mt-1 text-[15px] font-medium text-amber">{currency(totals.unassigned)}</p>
          <p className="mt-0.5 text-[11px] text-amber/80">
            {hasUnassigned
              ? `Review ${totals.unassignedCount} transaction${totals.unassignedCount === 1 ? "" : "s"}`
              : "Everything assigned"}
          </p>
        </button>
      </div>

      <div className="mt-5 border-t border-white/6 pt-4">
        <SpendingBreakdown spending={totals} />
      </div>

      {(totals.payments > 0 || totals.emiPrincipalBilled > 0) && (
        <p className="mt-3 text-[11px] leading-relaxed text-low">
          Not spending: {currency(totals.payments)} paid to the cards
          {totals.emiPrincipalBilled > 0 &&
            ` · ${currency(totals.emiPrincipalBilled)} of EMI instalments repaying earlier purchases`}
          .
        </p>
      )}
    </section>
  );
};

export default SpendingOverview;
