import React from "react";
import { useCreditCards, currency, formatMonth } from "../../context/CreditCardContext";
import AnimatedNumber from "../AnimatedNumber";
import InfoTip from "./InfoTip";
import { Calendar, Layers, Wallet, Check } from "../Icons";

/**
 * "Where do I stand with the banks?" — the bank's own figures, ranked.
 *
 * What you have to pay now is the headline. A credit balance is shown apart,
 * in its own colour, and is never netted against another card's bill. Account
 * outstanding and EMI are context, not instructions, so they sit smaller.
 */

export const HELP = {
  amountDue:
    "What this statement asks you to pay by the due date. A credit balance on one card is not subtracted from another card's bill.",
  minimumDue:
    "The least you can pay to avoid a late fee. Paying only this leaves the rest to attract interest.",
  creditBalance:
    "The statement's total amount due is negative: the bank has received more than it billed, so it owes you this. Banks can adjust credit balances (for example when an EMI is booked), so confirm with the bank before relying on it.",
  outstanding:
    "The whole account balance on the statement date, as the bank prints it. Unlike amount due, it can include EMI principal the bank has not billed you yet.",
  notYetBilled:
    "Total outstanding minus total amount due. On a card with EMIs this is mostly the principal of instalments still to come — owed, but not payable now.",
  emi:
    "Principal still to repay on EMI plans, worked out only from instalments printed on your statements up to the selected month. Future instalments are not this month's payable and are not counted as spending.",
};

const dueLabel = (iso) => {
  if (!iso) return null;
  const due = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(due.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((due - today) / 86400000);
  const date = due.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  if (days < 0) return { date, hint: `${-days} day${days === -1 ? "" : "s"} ago`, past: true };
  if (days === 0) return { date, hint: "today" };
  return { date, hint: `in ${days} day${days === 1 ? "" : "s"}` };
};

const MonthPicker = () => {
  const { availableMonths, monthsWithData, selectedMonth, setSelectedMonth } = useCreditCards();
  return (
    <select
      value={selectedMonth}
      onChange={(e) => setSelectedMonth(e.target.value)}
      className="field h-9 w-auto py-0 text-[13px]"
      aria-label="Statement month"
    >
      {availableMonths.map((month) => (
        <option key={month} value={month}>
          {formatMonth(month)}
          {monthsWithData.has(month) ? "" : " · not imported"}
        </option>
      ))}
    </select>
  );
};

const Label = ({ children, tip, className = "" }) => (
  <p className={`eyebrow flex items-center gap-1.5 ${className}`}>
    {children}
    {tip && <InfoTip text={tip} />}
  </p>
);

const PositionOverview = () => {
  const { position, emi, cardsById, selectedMonth, monthStatements } = useCreditCards();
  const due = dueLabel(position.nextDueDate);
  const hasStatements = position.statementCount > 0;
  const nothingToPay = hasStatements && position.payableNow <= 0;
  const creditCards = position.creditBalanceCards
    .map((id) => cardsById[id]?.cardName || id)
    .join(", ");
  const emiOut = emi.outstanding;

  return (
    <section className="card overflow-hidden">
      <div
        className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full blur-3xl"
        style={{ background: "radial-gradient(circle, rgba(204,251,79,0.18), transparent 68%)" }}
      />
      <div className="relative grid grid-cols-1 gap-5 p-5 sm:p-6 lg:grid-cols-12">
        {/* ---------- payable now ---------- */}
        <div className="lg:col-span-7">
          <div className="flex items-start justify-between gap-3">
            <div>
              <Label tip={HELP.amountDue}>Statement amount due</Label>
              <p className="mt-0.5 text-[11px] text-low">
                {formatMonth(selectedMonth)} · {position.statementCount} statement
                {position.statementCount === 1 ? "" : "s"}
              </p>
            </div>
            <MonthPicker />
          </div>

          <p className="display mt-4 text-[2.75rem] text-gradient-lime sm:text-6xl">
            <AnimatedNumber value={position.payableNow} format={currency} duration={1000} />
          </p>
          <p className="mt-1 flex items-center gap-1.5 text-[12px] text-mid">
            {!hasStatements && "No statements imported for this month yet."}
            {nothingToPay && (
              <>
                <Check className="h-3.5 w-3.5 text-mint" />
                Nothing to pay on these statements.
              </>
            )}
            {hasStatements && !nothingToPay &&
              `To pay across ${position.payableCount} card${position.payableCount === 1 ? "" : "s"}`}
          </p>

          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <div className="well p-3.5">
              <Label tip={HELP.minimumDue}>Minimum due</Label>
              <p className="tnum mt-1.5 text-lg font-medium text-hi">
                {hasStatements ? currency(position.minimumDue) : "—"}
              </p>
            </div>
            <div className="well p-3.5">
              <p className="eyebrow flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5" />
                Pay by
              </p>
              <p className={`tnum mt-1.5 text-lg font-medium ${due?.past ? "text-coral" : "text-hi"}`}>
                {due ? due.date : "—"}
              </p>
              {due && <p className="text-[11px] text-low">{due.hint}</p>}
            </div>
          </div>
        </div>

        {/* ---------- balances that are not "pay now" ---------- */}
        <div className="space-y-2.5 lg:col-span-5">
          {position.creditBalance > 0 && (
            <div
              className="rounded-2xl border p-3.5"
              style={{
                background: "color-mix(in srgb, var(--color-mint) 9%, transparent)",
                borderColor: "color-mix(in srgb, var(--color-mint) 30%, transparent)",
              }}
            >
              <Label tip={HELP.creditBalance} className="text-mint">
                Credit balance
              </Label>
              <p className="tnum mt-1.5 text-xl font-semibold text-mint">
                {currency(position.creditBalance)}
              </p>
              <p className="mt-0.5 text-[11.5px] leading-snug text-mint/85">
                {creditCards} owes you this — not an amount to pay. Subject to bank
                confirmation.
              </p>
            </div>
          )}

          <div className="well p-3.5">
            <Label tip={HELP.outstanding}>
              <Wallet className="h-3.5 w-3.5" />
              Account outstanding
            </Label>
            <p className="tnum mt-1.5 text-[17px] font-medium text-hi">
              {position.outstandingKnownCount ? currency(position.totalOutstanding) : "Not printed"}
            </p>
            <p className="mt-0.5 text-[11px] leading-snug text-low">
              {position.outstandingKnownCount < position.statementCount &&
                position.outstandingKnownCount > 0 &&
                `From ${position.outstandingKnownCount} of ${position.statementCount} statements. `}
              {position.outstandingKnownCount === 0 &&
                monthStatements.length > 0 &&
                "Re-sync these statements to read it. "}
              {position.notYetBilled > 0 && (
                <>
                  Includes {currency(position.notYetBilled)} not yet billed{" "}
                  <InfoTip text={HELP.notYetBilled} align="left" />
                </>
              )}
            </p>
          </div>

          <div
            className="rounded-2xl border p-3.5"
            style={{
              background: "color-mix(in srgb, var(--color-violet) 7%, transparent)",
              borderColor: "color-mix(in srgb, var(--color-violet) 22%, transparent)",
            }}
          >
            <Label tip={HELP.emi} className="text-violet">
              <Layers className="h-3.5 w-3.5" />
              Outstanding EMI
            </Label>
            <p className="tnum mt-1.5 text-[17px] font-medium text-hi">
              {emiOut.activeCount === 0
                ? currency(0)
                : emiOut.principalKnownCount
                  ? currency(emiOut.remainingPrincipal)
                  : "Unknown"}
            </p>
            <p className="mt-0.5 text-[11px] leading-snug text-low">
              {emiOut.activeCount === 0
                ? "No active EMI plans."
                : `${emiOut.activeCount} active plan${emiOut.activeCount === 1 ? "" : "s"} · ${
                    emiOut.remainingInstalments
                  } instalments left`}
              {emiOut.principalUnknownCount > 0 &&
                ` · principal unknown for ${emiOut.principalUnknownCount}`}
              {emiOut.principalKnownCount > 0 && emiOut.principalUnknownCount > 0 && " (not included)"}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};

export default PositionOverview;
