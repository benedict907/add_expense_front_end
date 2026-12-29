/**
 * The credit-card money model: what a statement row *means*.
 *
 * The backend stores each row as the bank printed it — an amount, a coarse
 * `transactionType`, an `isEMI` flag. That is not enough to answer "how much
 * did I spend", because the same rupees show up more than once when a
 * purchase is converted to EMI:
 *
 *   08 Oct  AMAZON IN                    79,056.52 D   ← the purchase
 *   08 Oct  AMAZON IN                    78,857.52 C   ┐ the bank reverses it…
 *   08 Oct  AMAZON IN                       199.00 C   ┘
 *   11 Oct  TRANSFER TO MERCHANT EMI     79,056.52     ← …and books it as a loan
 *   07 Nov  FP EMI 01/09                 10,089.90 M   ← instalment 1 of 9
 *   07 Nov  INTEREST ON EMI               1,791.93 D   ← the real cost of EMI
 *
 * Adding up the debits reports ₹1.7 lakh of spending for one ₹79k purchase.
 * The rules here count the purchase once, when it was made; treat the
 * reversal and the booking as one linked conversion (never spending, never a
 * refund); keep principal repayments out of spending; and count interest, fees
 * and tax as the genuine expenses they are.
 *
 * Everything is derived at read time from stored fields, so historical
 * statements get the same rules without rewriting a single record.
 */

// ---------- classifications ----------

export const PURCHASE = "PURCHASE";
export const EMI_CONVERSION = "EMI_CONVERSION";
export const EMI_PRINCIPAL = "EMI_PRINCIPAL";
export const EMI_INTEREST = "EMI_INTEREST";
export const INTEREST = "INTEREST";
export const PROCESSING_FEE = "PROCESSING_FEE";
export const TAX = "TAX";
export const PAYMENT = "PAYMENT";
export const REFUND_CREDIT = "REFUND_CREDIT";
export const FUEL_SURCHARGE = "FUEL_SURCHARGE";
export const ANNUAL_FEE = "ANNUAL_FEE";
export const OTHER_CHARGE = "OTHER_CHARGE";

export const CLASSIFICATIONS = [
  PURCHASE,
  EMI_CONVERSION,
  EMI_PRINCIPAL,
  EMI_INTEREST,
  INTEREST,
  PROCESSING_FEE,
  TAX,
  ANNUAL_FEE,
  FUEL_SURCHARGE,
  OTHER_CHARGE,
  REFUND_CREDIT,
  PAYMENT,
];

export const CLASSIFICATION_LABELS = {
  [PURCHASE]: "Purchase",
  [EMI_CONVERSION]: "EMI conversion",
  [EMI_PRINCIPAL]: "EMI principal",
  [EMI_INTEREST]: "EMI interest",
  [INTEREST]: "Interest",
  [PROCESSING_FEE]: "Processing fee",
  [TAX]: "GST / tax",
  [PAYMENT]: "Payment",
  [REFUND_CREDIT]: "Refund / credit",
  [FUEL_SURCHARGE]: "Fuel surcharge",
  [ANNUAL_FEE]: "Annual fee",
  [OTHER_CHARGE]: "Other charge",
};

/** One-line explanations, used as tooltips wherever a label appears. */
export const CLASSIFICATION_HELP = {
  [PURCHASE]: "Something bought on the card. Counted as spending once, in the month it was made.",
  [EMI_CONVERSION]:
    "The bank moving an existing purchase into an EMI plan. Not a second purchase and not a refund, so it never counts as spending.",
  [EMI_PRINCIPAL]:
    "Repays the price of something already bought. Not new spending — the purchase was counted when it was made.",
  [EMI_INTEREST]: "Interest charged for paying in instalments. A real cost, so it counts as spending.",
  [INTEREST]: "Interest or finance charges on the card balance. Counts as spending.",
  [PROCESSING_FEE]: "One-off fee for converting a purchase to EMI. Counts as spending.",
  [TAX]: "GST charged on fees and interest. Counts as spending.",
  [PAYMENT]: "Money you paid to the card. It clears the balance; it is neither income nor spending.",
  [REFUND_CREDIT]: "Refunds, cashback and waivers. They reduce spending.",
  [FUEL_SURCHARGE]: "Surcharge on a fuel purchase. Counts as spending (any waiver comes back as a credit).",
  [ANNUAL_FEE]: "The card's annual or renewal fee. Counts as spending.",
  [OTHER_CHARGE]: "Any other bank charge (late fee, payment fees). Counts as spending.",
};

/** Classifications that are money spent. Everything else moves balance only. */
const CHARGES = new Set([
  PURCHASE,
  EMI_INTEREST,
  INTEREST,
  PROCESSING_FEE,
  TAX,
  ANNUAL_FEE,
  FUEL_SURCHARGE,
  OTHER_CHARGE,
]);

/** Charges that are the cost of credit rather than things bought. */
export const COST_OF_CREDIT = new Set([
  EMI_INTEREST,
  INTEREST,
  PROCESSING_FEE,
  TAX,
  ANNUAL_FEE,
  FUEL_SURCHARGE,
  OTHER_CHARGE,
]);

// ---------- wording ----------

// "(EXCL TAX 12.42)" says how much tax was billed separately; it does not make
// the row a tax row.
const EXCL_TAX = /\(?\s*excl(?:uding)?\.?\s+tax[^)]*\)?/gi;
const CONVERSION_WORDS =
  /\btransfer\s+to\s+(?:merchant\s+)?emi\b|\bemi\s+conv(?:ersion)?\b|\bconver(?:ted|sion)\s+(?:to|into)\s+emi\b|\bemi\s+booking\b/i;
// "(Convert To EMI)" is an offer printed on ordinary purchases, not a conversion.
const CONVERSION_OFFER = /\(?\s*convert\s+to\s+emi\s*\)?/gi;
const PRINCIPAL_WORDS = /\bprin(?:cipal)?\b/i;
const INSTALMENT_WORDS = /\b(instal?l?ment|amortization|fp\s+emi|emi\s+\d)/i;
const PROGRESS = /[(<]?\b(\d{1,3})\s*(?:\/|of)\s*(\d{1,3})\b[)>]?/i;
const TAX_WORDS = /\b[ics]?gst\b|\bservice\s+tax\b|\btax\b/i;
const PROCESSING_WORDS = /\bproc(?:essing)?\.?\s*fee|\bemi\s+fee\b|\bconversion\s+fee\b|\bforeclosure\b/i;
const ANNUAL_WORDS = /\b(annual|renewal|joining|membership)\s+fee/i;
const FUEL_SURCHARGE_WORDS = /\bfuel\s+surcharge\b/i;
// Card payments that older imports stored as plain credits: HDFC's
// "CC PAYMENT … PayZapp", Kotak's "MB2CC/UPI/…", Bharat BillPay.
const PAYMENT_WORDS =
  /\b(payment\s+received|payment\s+recd|pymt\s+recd|thank\s?you|autopay|auto\s?debit|cc\s?payment|mb2cc|bbps|bill\s?pay)\b/i;

const textOf = (txn) => `${txn.description || ""}`;
const withoutOffer = (text) => text.replace(CONVERSION_OFFER, " ");

export const isConversionWording = (txn) =>
  CONVERSION_WORDS.test(withoutOffer(textOf(txn)));

/**
 * Which way the money moved. Rows synced after the fix carry `isCredit`; older
 * ones fall back to their type, which already separated credits from debits.
 */
export const isCreditRow = (txn) =>
  typeof txn.isCredit === "boolean"
    ? txn.isCredit
    : ["PAYMENT", "REFUND", "CREDIT"].includes(txn.transactionType);

const amountOf = (txn) => Math.abs(Number(txn.amount) || 0);

/** EMI progress ("01/09" → {number: 1, tenure: 9}) from stored fields or text. */
export function emiProgress(txn) {
  if (txn.emiNumber && txn.emiTenure) {
    return { number: Number(txn.emiNumber), tenure: Number(txn.emiTenure) };
  }
  const match = PROGRESS.exec(textOf(txn));
  if (!match) return null;
  const number = Number(match[1]);
  const tenure = Number(match[2]);
  return number >= 1 && number <= tenure && tenure <= 60 ? { number, tenure } : null;
}

/**
 * Classify one row on its own, before any linking.
 *
 * Linking (below) can only move a row *into* EMI_CONVERSION — a credit that
 * turns out to be the reversal half of a conversion.
 */
export function classifyTransaction(txn) {
  const type = txn.transactionType;
  const text = textOf(txn);

  if (isCreditRow(txn)) {
    if (type === "PAYMENT" || (type !== "REFUND" && PAYMENT_WORDS.test(text))) return PAYMENT;
    if (isConversionWording(txn)) return EMI_CONVERSION;
    return REFUND_CREDIT;
  }

  if (type === "EMI_CONVERSION" || isConversionWording(txn)) return EMI_CONVERSION;
  if (type === "PAYMENT") return PAYMENT;

  const plain = text.replace(EXCL_TAX, " ");
  if (type === "INTEREST") return txn.isEMI ? EMI_INTEREST : INTEREST;
  if (type === "FEE" || type === "OTHER") {
    if (PROCESSING_WORDS.test(plain)) return PROCESSING_FEE;
    if (ANNUAL_WORDS.test(plain)) return ANNUAL_FEE;
    if (FUEL_SURCHARGE_WORDS.test(plain)) return FUEL_SURCHARGE;
    if (TAX_WORDS.test(plain)) return TAX;
    return OTHER_CHARGE;
  }
  if (type === "EMI") {
    // A real instalment says so: a progress marker, principal or
    // amortisation wording. An EMI-flagged row with none of that is a
    // purchase carrying an "EMI / personal loan" offer tag.
    if (PRINCIPAL_WORDS.test(text) || INSTALMENT_WORDS.test(text) || emiProgress(txn)) {
      return EMI_PRINCIPAL;
    }
    return PURCHASE;
  }
  if (FUEL_SURCHARGE_WORDS.test(plain) && !/waiver/i.test(plain)) return FUEL_SURCHARGE;
  return PURCHASE;
}

// ---------- linking EMI conversions ----------

const DAY = 86400000;
const dayOf = (iso) => {
  const time = Date.parse(iso || "");
  return Number.isNaN(time) ? null : Math.floor(time / DAY);
};

// Words that describe the EMI machinery rather than the merchant.
const NOISE = new Set([
  "emi", "conv", "conversion", "transfer", "merchant", "to", "for", "fee", "proc",
  "processing", "prin", "principal", "int", "interest", "excl", "tax", "convert",
  "the", "of", "on", "and", "amount", "amortization", "fp", "in", "cr", "dr",
]);

export function merchantTokens(txn) {
  const source = `${txn.merchant || ""} ${withoutOffer(txn.description || "")}`.toLowerCase();
  return new Set(
    source
      .replace(/[^a-z0-9 ]+/g, " ")
      .split(/\s+/)
      .filter((word) => word.length >= 3 && !/^\d+$/.test(word) && !NOISE.has(word))
  );
}

const overlaps = (a, b) => [...a].some((token) => b.has(token));

const AMOUNT_TOLERANCE = (amount) => Math.max(1, amount * 0.002);
const closeTo = (a, b) => Math.abs(a - b) <= AMOUNT_TOLERANCE(Math.max(a, b));

/** Smallest subset (1–3 rows) of `rows` whose amounts add up to `target`. */
function subsetSumming(rows, target) {
  const n = rows.length;
  for (let i = 0; i < n; i += 1) {
    if (closeTo(amountOf(rows[i]), target)) return [rows[i]];
  }
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      if (closeTo(amountOf(rows[i]) + amountOf(rows[j]), target)) return [rows[i], rows[j]];
    }
  }
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      for (let k = j + 1; k < n; k += 1) {
        const total = amountOf(rows[i]) + amountOf(rows[j]) + amountOf(rows[k]);
        if (closeTo(total, target)) return [rows[i], rows[j], rows[k]];
      }
    }
  }
  return null;
}

/** Rows that must be told apart even when two share every field. */
const keyOf = (txn) => `${txn.statementId}/${txn.transactionId}`;

/**
 * Find each EMI conversion's original purchase and the credits that reversed it.
 *
 * Signals, in order of strength: the conversion row itself (its wording); the
 * amount, within paise; the card; the merchant named on both rows; and the
 * dates (the purchase precedes its conversion by days, not months). Amount
 * alone is never enough when more than one purchase could match.
 *
 * Returns Map<rowKey, {groupId, role}> with role ORIGINAL_PURCHASE, BOOKING or
 * REVERSAL.
 */
export function linkEmiConversions(rows) {
  const links = new Map();
  const base = new Map(rows.map((txn) => [keyOf(txn), classifyTransaction(txn)]));
  const anchors = rows
    .filter((txn) => base.get(keyOf(txn)) === EMI_CONVERSION)
    .sort((a, b) => (a.transactionDate || "").localeCompare(b.transactionDate || ""));

  anchors.forEach((anchor) => {
    const amount = amountOf(anchor);
    const anchorDay = dayOf(anchor.transactionDate);
    const anchorTokens = merchantTokens(anchor);
    const groupId = `emi:${keyOf(anchor)}`;
    links.set(keyOf(anchor), { groupId, role: isCreditRow(anchor) ? "REVERSAL" : "BOOKING" });

    const candidates = rows.filter((txn) => {
      if (txn.cardId !== anchor.cardId || links.has(keyOf(txn))) return false;
      if (base.get(keyOf(txn)) !== PURCHASE || !closeTo(amountOf(txn), amount)) return false;
      const d = dayOf(txn.transactionDate);
      return anchorDay == null || d == null || (d >= anchorDay - 60 && d <= anchorDay + 3);
    });
    const named = anchorTokens.size
      ? candidates.filter((txn) => overlaps(anchorTokens, merchantTokens(txn)))
      : [];
    const pool = named.length ? named : candidates;
    // Two indistinguishable purchases: refuse to guess which was converted.
    if (pool.length !== 1) return;
    const purchase = pool[0];
    links.set(keyOf(purchase), { groupId, role: "ORIGINAL_PURCHASE" });

    // A booking row (no credit of its own) means the bank reversed the
    // purchase with separate credits — find those so they are not read as a
    // refund that cancels the purchase.
    if (isCreditRow(anchor)) return;
    const purchaseDay = dayOf(purchase.transactionDate);
    const purchaseTokens = merchantTokens(purchase);
    const credits = rows.filter((txn) => {
      if (txn.cardId !== anchor.cardId || links.has(keyOf(txn))) return false;
      if (base.get(keyOf(txn)) !== REFUND_CREDIT) return false;
      if (!overlaps(purchaseTokens, merchantTokens(txn))) return false;
      const d = dayOf(txn.transactionDate);
      return (
        d == null ||
        purchaseDay == null ||
        (d >= purchaseDay - 3 && d <= (anchorDay ?? purchaseDay) + 3)
      );
    });
    const reversal = subsetSumming(credits, amount);
    (reversal || []).forEach((txn) => links.set(keyOf(txn), { groupId, role: "REVERSAL" }));
  });

  return links;
}

export const previousMonth = (key) => {
  const [y, m] = String(key || "").split("-").map(Number);
  if (!y || !m) return "";
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

/**
 * Every row with `classification` and, where linked, `emiLink`.
 *
 * Takes the full transaction list (all months, all cards) so a conversion can
 * find a purchase on the previous statement. With `statements`, a credit that
 * pays off exactly the previous statement's amount due is recognised as the
 * payment it is, whatever the bank called it.
 */
export function annotateTransactions(transactions, statements = []) {
  const links = linkEmiConversions(transactions);
  const amountDue = new Map(
    statements
      .filter((s) => Number(s.totalAmount) > 0)
      .map((s) => [`${s.cardId}|${s.statementMonth}`, Number(s.totalAmount)])
  );
  const annotated = transactions.map((txn) => {
    const link = links.get(keyOf(txn)) || null;
    let classification = classifyTransaction(txn);
    if (link && link.role !== "ORIGINAL_PURCHASE") classification = EMI_CONVERSION;
    if (classification === REFUND_CREDIT && txn.transactionType !== "REFUND") {
      const due = amountDue.get(`${txn.cardId}|${previousMonth(txn.statementMonth)}`);
      if (due && Math.abs(amountOf(txn) - due) <= 1) classification = PAYMENT;
    }
    return { ...txn, classification, emiLink: link };
  });

  // An instalment row that is not worded as principal ("FP EMI 01/09") can
  // hold the interest that the same statement also bills on its own row on
  // the same day ("INTEREST ON EMI"). Its principal is the difference;
  // counting the whole instalment would bill that interest twice.
  const interestByDay = new Map();
  annotated.forEach((txn) => {
    if (txn.classification !== EMI_INTEREST) return;
    const key = `${txn.statementId}|${(txn.transactionDate || "").slice(0, 10)}`;
    interestByDay.set(key, [...(interestByDay.get(key) || []), txn]);
  });
  annotated.forEach((txn) => {
    if (txn.classification !== EMI_PRINCIPAL) return;
    if (PRINCIPAL_WORDS.test(textOf(txn)) || txn.emiIncludesInterest === false) return;
    const day = interestByDay.get(`${txn.statementId}|${(txn.transactionDate || "").slice(0, 10)}`);
    if (!day || day.length !== 1) return;
    const principal = amountOf(txn) - amountOf(day[0]);
    if (principal > 0) txn.principalAmount = Math.round(principal * 100) / 100;
  });
  return annotated;
}

/** The principal an EMI_PRINCIPAL row repays (interest taken out if it holds some). */
export const principalOf = (txn) => txn.principalAmount ?? amountOf(txn);

const classOf = (txn) => txn.classification ?? classifyTransaction(txn);

// ---------- spending ----------

/**
 * What a row contributes to spending: charges add, refunds and credits take
 * away, everything else (payments, conversions, principal) is zero.
 */
export function spendAmount(txn) {
  const cls = classOf(txn);
  if (CHARGES.has(cls)) return amountOf(txn);
  if (cls === REFUND_CREDIT) return -amountOf(txn);
  return 0;
}

/**
 * What a row adds to its person's share of the bill: their spending plus the
 * EMI instalments they are repaying. Principal is not new spending, but the
 * person who took the EMI still owes it every month.
 */
export function ownerAmount(txn) {
  return classOf(txn) === EMI_PRINCIPAL ? principalOf(txn) : spendAmount(txn);
}

/** Direction-signed amount: debits positive, credits negative. For exports. */
export const signedAmount = (txn) => (isCreditRow(txn) ? -1 : 1) * amountOf(txn);

/**
 * Whether a row should be assigned to a person.
 *
 * Spending rows, and EMI principal (whose EMI it is matters for dues and the
 * plan list, even though principal is not spending). A refund reverses one
 * person's purchase, so it needs an owner too. Cashback, waivers, payments and
 * conversions belong to the card.
 */
export function needsOwner(txn) {
  const cls = classOf(txn);
  if (CHARGES.has(cls) || cls === EMI_PRINCIPAL) return true;
  return cls === REFUND_CREDIT && txn.transactionType === "REFUND";
}

/** Rows that count toward a person's total: owned rows plus claimed credits. */
export const countsTowardOwner = (txn) => {
  const cls = classOf(txn);
  if (cls === PAYMENT || cls === EMI_CONVERSION) return false;
  return needsOwner(txn) || Boolean(txn.ownerId);
};

/**
 * Spending totals for a set of rows, broken down the way the dashboard shows
 * them. `total` nets every credit, claimed or not. `byOwner` is what each
 * person owes — their spending plus their EMI instalments — and
 * `unattributedCredits` holds credits nobody claimed, so
 * `sum(byOwner) + unattributedCredits === total + emiPrincipalBilled`.
 */
export function spendingSummary(rows, unassignedKey = "__unassigned__") {
  const summary = {
    total: 0,
    purchases: 0,
    refunds: 0,
    interest: 0,
    fees: 0,
    taxes: 0,
    costOfCredit: 0,
    emiPrincipalBilled: 0,
    payments: 0,
    byOwner: {},
    byCard: {},
    unassigned: 0,
    unassignedCount: 0,
    unattributedCredits: 0,
  };

  rows.forEach((txn) => {
    const cls = classOf(txn);
    const amount = spendAmount(txn);
    const raw = amountOf(txn);
    summary.total += amount;
    summary.byCard[txn.cardId] = (summary.byCard[txn.cardId] || 0) + amount;

    if (cls === PURCHASE) summary.purchases += raw;
    else if (cls === REFUND_CREDIT) summary.refunds += raw;
    else if (cls === EMI_INTEREST || cls === INTEREST) summary.interest += raw;
    else if (cls === TAX) summary.taxes += raw;
    else if (COST_OF_CREDIT.has(cls)) summary.fees += raw;
    else if (cls === EMI_PRINCIPAL) summary.emiPrincipalBilled += principalOf(txn);
    else if (cls === PAYMENT) summary.payments += raw;
    if (COST_OF_CREDIT.has(cls)) summary.costOfCredit += raw;

    if (countsTowardOwner(txn)) {
      const owner = txn.ownerId || unassignedKey;
      const owed = ownerAmount(txn);
      summary.byOwner[owner] = (summary.byOwner[owner] || 0) + owed;
      if (!txn.ownerId) {
        summary.unassigned += owed;
        summary.unassignedCount += 1;
      }
    } else {
      summary.unattributedCredits += amount;
    }
  });

  return summary;
}

// ---------- splitting one bill ----------

/**
 * Who pays what on one card's bill, worked out the way the bank works out the
 * amount due: last bill + charges − payments − credits.
 *
 * "Last bill" is the previous statement's amount due when it is held. The
 * printed previous balance is only a fallback: some banks (SBI) include EMI
 * principal not yet billed in it, which nobody owes this month.
 *
 * Each person's share is their charges for the cycle (EMI instalments
 * included). A credit first covers whatever the payments left unpaid on the
 * previous bill — that refund has already been spent settling the last bill —
 * and only the rest reduces its owner's share. Unpaid previous balance no
 * credit covered shows as `carried`; an overpayment shows as `paidAhead`.
 *
 * With the statement read correctly,
 * `sum(byOwner) + unclaimedCredits + carried − paidAhead === amountDue`.
 */
export function billShares(rows, statement, unassignedKey = "__unassigned__", previousStatement = null) {
  const shares = { byOwner: {}, unassigned: 0, unassignedCount: 0, unclaimedCredits: 0, carried: 0, paidAhead: 0 };
  const add = (txn, amount) => {
    const owner = txn.ownerId || unassignedKey;
    shares.byOwner[owner] = (shares.byOwner[owner] || 0) + amount;
    if (!txn.ownerId) {
      shares.unassigned += amount;
      shares.unassignedCount += 1;
    }
  };

  // A purchase converted to EMI on this same statement is cancelled by the
  // bank's reversal; only its instalments are billed.
  const reversed = new Set(
    rows.filter((txn) => txn.emiLink?.role === "REVERSAL").map((txn) => txn.emiLink.groupId)
  );
  const credits = [];
  let paid = 0;
  rows.forEach((txn) => {
    const cls = classOf(txn);
    if (txn.emiLink?.role === "ORIGINAL_PURCHASE" && reversed.has(txn.emiLink.groupId)) return;
    if (cls === PAYMENT) paid += amountOf(txn);
    else if (cls === REFUND_CREDIT) credits.push(txn);
    else if (cls === EMI_CONVERSION) return;
    else if (cls === EMI_PRINCIPAL) add(txn, principalOf(txn));
    else if (CHARGES.has(cls)) add(txn, amountOf(txn));
  });

  const previous = num(previousStatement?.totalAmount) ?? num(statement?.previousBalance);
  let unpaid = Number.isFinite(previous) ? previous - paid : 0;
  if (unpaid < 0) {
    shares.paidAhead = -unpaid;
    unpaid = 0;
  }

  credits
    .slice()
    .sort((a, b) => (a.transactionDate || "").localeCompare(b.transactionDate || ""))
    .forEach((txn) => {
      const used = Math.min(unpaid, amountOf(txn));
      unpaid -= used;
      const rest = amountOf(txn) - used;
      if (rest <= 0) return;
      if (txn.ownerId || needsOwner(txn)) add(txn, -rest);
      else shares.unclaimedCredits -= rest;
    });

  const paise = (x) => Math.round(x * 100) / 100;
  shares.carried = paise(unpaid);
  shares.paidAhead = paise(shares.paidAhead);
  return shares;
}

// ---------- statement position ----------

const num = (value) => (value === null || value === undefined || value === "" ? null : Number(value));

/**
 * The bank's own figures for one statement, kept apart.
 *
 *  amountDue        what this statement asks you to pay. Negative = a credit
 *                   balance: the bank owes you, there is nothing to pay.
 *  totalOutstanding the whole account balance, which can include EMI
 *                   principal the bank has not billed yet.
 *  notYetBilled     totalOutstanding − amountDue, when both are printed. On
 *                   EMI cards this is the principal of instalments to come.
 */
export function statementPosition(statement) {
  if (!statement) return null;
  const amountDue = num(statement.totalAmount);
  const totalOutstanding = num(statement.totalOutstanding);
  const notYetBilled =
    amountDue != null && totalOutstanding != null
      ? Math.round((totalOutstanding - amountDue) * 100) / 100
      : null;
  return {
    amountDue,
    payableNow: amountDue != null ? Math.max(amountDue, 0) : null,
    isCreditBalance: amountDue != null && amountDue < 0,
    creditBalance: amountDue != null && amountDue < 0 ? -amountDue : 0,
    minimumDue: num(statement.minimumDue),
    dueDate: statement.dueDate || null,
    totalOutstanding,
    notYetBilled: notYetBilled != null && notYetBilled > 0 ? notYetBilled : null,
  };
}

/**
 * Figures across every card's statement for a month.
 *
 * A credit balance on one card is never netted against another card's bill:
 * SBI owing you money does not reduce what you owe ICICI.
 */
export function portfolioPosition(statements) {
  const positions = statements.map((s) => ({ statement: s, ...statementPosition(s) }));
  const sum = (pick) => positions.reduce((total, p) => total + (pick(p) || 0), 0);
  const payable = positions.filter((p) => (p.payableNow || 0) > 0);
  const nextDue = payable
    .map((p) => p.dueDate)
    .filter(Boolean)
    .sort()[0] || null;
  return {
    payableNow: sum((p) => p.payableNow),
    minimumDue: sum((p) => p.minimumDue),
    nextDueDate: nextDue,
    payableCount: payable.length,
    creditBalance: sum((p) => p.creditBalance),
    creditBalanceCards: positions.filter((p) => p.isCreditBalance).map((p) => p.statement.cardId),
    totalOutstanding: sum((p) => p.totalOutstanding),
    outstandingKnownCount: positions.filter((p) => p.totalOutstanding != null).length,
    notYetBilled: sum((p) => p.notYetBilled),
    statementCount: positions.length,
  };
}

// ---------- EMI plans ----------

const monthIndex = (key) => {
  const [y, m] = String(key || "").split("-").map(Number);
  return y && m ? y * 12 + (m - 1) : null;
};
const monthFromIndex = (index) =>
  `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;

/** Which part of an instalment a row is. */
function legComponent(txn) {
  const cls = classOf(txn);
  if (cls === EMI_INTEREST) return "interest";
  if (cls === EMI_PRINCIPAL) return PRINCIPAL_WORDS.test(textOf(txn)) ? "principal" : "instalment";
  if (cls === PROCESSING_FEE && txn.isEMI) return "fee";
  return null;
}

const round2 = (value) => (value == null ? null : Math.round(value * 100) / 100);

/**
 * One entry per EMI plan, assembled from its legs across statements.
 *
 * A plan is identified by card, tenure and start month (statement month of
 * instalment n, minus n−1) — stable across months even when the bank
 * truncates the merchant name differently each time. Legs without a progress
 * marker (SBI's "INTEREST ON EMI") join the one plan on that statement still
 * missing that component; if that is ambiguous they stay unlinked.
 *
 * Anything the statements do not establish is null — the UI shows it as
 * unknown. Nothing is estimated from a rate or a schedule.
 *
 * With `asOfMonth` (YYYY-MM), later statements are ignored, so plans read as
 * they stood that month.
 */
export function buildEmiPlans(allAnnotated, asOfMonth = null) {
  const annotated = asOfMonth
    ? allAnnotated.filter((txn) => txn.statementMonth && txn.statementMonth <= asOfMonth)
    : allAnnotated;
  const plans = new Map();
  const legsByStatement = new Map();

  const planFor = (txn, progress) => {
    const index = monthIndex(txn.statementMonth);
    if (index == null) return null;
    const start = index - (progress.number - 1);
    const id = `${txn.cardId}|${progress.tenure}|${monthFromIndex(start)}`;
    if (!plans.has(id)) {
      plans.set(id, {
        id,
        cardId: txn.cardId,
        tenure: progress.tenure,
        startMonth: monthFromIndex(start),
        legs: {},
        names: new Set(),
        tokens: new Set(),
      });
    }
    return plans.get(id);
  };

  const addLeg = (plan, txn, component) => {
    const month = txn.statementMonth;
    const legs = (plan.legs[month] ??= { fees: [] });
    if (component === "fee") legs.fees.push(txn);
    else if (!legs[component]) legs[component] = txn;
    merchantTokens(txn).forEach((t) => plan.tokens.add(t));
    const name = withoutOffer(textOf(txn))
      .replace(PROGRESS, " ")
      .replace(EXCL_TAX, " ")
      .replace(/\b(emi|prin(?:cipal)?|for|int-?|interest|amount|amortization|fp|on)\b|-\s*0\b/gi, " ")
      .replace(/[<>()]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (name.length >= 3) plan.names.add(name);
  };

  // Pass 1: legs that carry their own n/N.
  const unmarked = [];
  annotated.forEach((txn) => {
    const component = legComponent(txn);
    if (!component) return;
    const progress = emiProgress(txn);
    if (progress && component !== "fee") {
      const plan = planFor(txn, progress);
      if (plan) {
        addLeg(plan, txn, component);
        const key = `${txn.cardId}|${txn.statementMonth}`;
        if (!legsByStatement.has(key)) legsByStatement.set(key, new Set());
        legsByStatement.get(key).add(plan);
        return;
      }
    }
    unmarked.push({ txn, component });
  });

  // Pass 2: legs without a marker join the unique plan on their statement
  // that is still missing that component.
  const unlinked = [];
  unmarked.forEach(({ txn, component }) => {
    const onStatement = [...(legsByStatement.get(`${txn.cardId}|${txn.statementMonth}`) || [])];
    const open =
      component === "fee"
        ? onStatement
        : onStatement.filter((plan) => {
            const legs = plan.legs[txn.statementMonth] || {};
            if (component === "interest") return !legs.interest;
            return !legs.principal && !legs.instalment;
          });
    const named = open.filter((plan) => overlaps(plan.tokens, merchantTokens(txn)));
    const pool = named.length === 1 ? named : open;
    if (pool.length === 1) addLeg(pool[0], txn, component);
    else unlinked.push(txn);
  });

  // Conversions, to recover the original amount, merchant and date.
  const conversions = new Map();
  annotated.forEach((txn) => {
    if (!txn.emiLink) return;
    if (!conversions.has(txn.emiLink.groupId)) conversions.set(txn.emiLink.groupId, { rows: [] });
    conversions.get(txn.emiLink.groupId).rows.push(txn);
  });
  const conversionList = [...conversions.values()].map((group) => {
    const purchase = group.rows.find((r) => r.emiLink.role === "ORIGINAL_PURCHASE") || null;
    const anchor =
      group.rows.find((r) => r.emiLink.role === "BOOKING") ||
      group.rows.find((r) => r.emiLink.role === "REVERSAL" && isConversionWording(r)) ||
      group.rows[0];
    return {
      cardId: anchor.cardId,
      statementMonth: anchor.statementMonth,
      date: anchor.transactionDate,
      amount: amountOf(anchor),
      purchase,
      tokens: new Set([...merchantTokens(anchor), ...(purchase ? merchantTokens(purchase) : [])]),
      used: false,
    };
  });

  // Processing fees billed with the conversion, matched by card and month.
  const emiFees = annotated.filter((t) => legComponent(t) === "fee" && !emiProgress(t));

  const latestStatementByCard = {};
  annotated.forEach((txn) => {
    const i = monthIndex(txn.statementMonth);
    if (i != null && (latestStatementByCard[txn.cardId] ?? -1) < i) latestStatementByCard[txn.cardId] = i;
  });

  const result = [...plans.values()].map((plan) => {
    const months = Object.keys(plan.legs).sort();
    const lastMonth = months[months.length - 1];
    const last = plan.legs[lastMonth];
    const startIndex = monthIndex(plan.startMonth);

    const numberIn = (month) => monthIndex(month) - startIndex + 1;
    const paid = numberIn(lastMonth);

    // Instalment basis. SBI's instalment row already holds the interest it
    // bills on a separate row; principal-only legs (Kotak, ICICI) do not.
    const principalOf = (legs) => {
      if (!legs) return null;
      if (legs.principal) return amountOf(legs.principal);
      if (legs.instalment) {
        const includes = legs.instalment.emiIncludesInterest;
        if (includes === true) return legs.interest ? amountOf(legs.instalment) - amountOf(legs.interest) : null;
        if (includes === false) return amountOf(legs.instalment);
      }
      return null;
    };
    const instalmentOf = (legs) => {
      if (!legs) return null;
      if (legs.instalment && legs.instalment.emiIncludesInterest === true) return amountOf(legs.instalment);
      const principal = principalOf(legs);
      if (principal != null && legs.interest) return principal + amountOf(legs.interest);
      return null;
    };

    const conversion =
      conversionList.find(
        (c) =>
          !c.used &&
          c.cardId === plan.cardId &&
          [startIndex, startIndex - 1].includes(monthIndex(c.statementMonth)) &&
          overlaps(c.tokens, plan.tokens)
      ) ||
      (() => {
        const candidates = conversionList.filter(
          (c) =>
            !c.used &&
            c.cardId === plan.cardId &&
            [startIndex, startIndex - 1].includes(monthIndex(c.statementMonth))
        );
        return candidates.length === 1 ? candidates[0] : null;
      })();
    if (conversion) conversion.used = true;

    // Remaining principal only when every instalment's principal so far is on
    // a statement we hold, and the original amount is known.
    let principalPaid = 0;
    let principalComplete = Boolean(conversion);
    for (let n = 1; n <= paid; n += 1) {
      const p = principalOf(plan.legs[monthFromIndex(startIndex + n - 1)]);
      if (p == null) {
        principalComplete = false;
        break;
      }
      principalPaid += p;
    }

    const fees = [
      ...months.flatMap((m) => plan.legs[m].fees),
      ...(conversion
        ? emiFees.filter(
            (f) =>
              f.cardId === plan.cardId &&
              f.statementMonth === conversion.statementMonth &&
              !months.some((m) => plan.legs[m].fees.includes(f))
          )
        : []),
    ];
    const interestPaid = months.reduce(
      (total, m) => total + (plan.legs[m].interest ? amountOf(plan.legs[m].interest) : 0),
      0
    );
    // Every row of the plan, and who they are assigned to.
    const rows = [
      ...new Set([
        ...months.flatMap((m) =>
          ["principal", "instalment", "interest"].map((c) => plan.legs[m][c]).filter(Boolean)
        ),
        ...fees,
      ]),
    ];
    const ownerIds = [...new Set(rows.map((r) => r.ownerId).filter(Boolean))];

    const monthlyEmi = instalmentOf(last);
    const remaining = Math.max(plan.tenure - paid, 0);
    const lastSeenIndex = monthIndex(lastMonth);
    const status =
      remaining === 0
        ? "COMPLETED"
        : (latestStatementByCard[plan.cardId] ?? lastSeenIndex) > lastSeenIndex
          ? "NOT_SEEN"
          : "ACTIVE";

    const merchant =
      (
        conversion?.purchase?.description ||
        [...plan.names].sort((a, b) => b.length - a.length)[0] ||
        ""
      )
        .replace(CONVERSION_OFFER, " ")
        .replace(/^[\s#*\-–.]+/, "")
        .replace(/\s+/g, " ")
        .trim() || null;

    return {
      id: plan.id,
      cardId: plan.cardId,
      merchant,
      originalAmount: conversion ? round2(conversion.amount) : null,
      conversionDate: conversion?.date || null,
      purchaseDate: conversion?.purchase?.transactionDate || null,
      tenure: plan.tenure,
      paid,
      remaining,
      startMonth: plan.startMonth,
      lastSeenMonth: lastMonth,
      monthlyEmi: round2(monthlyEmi),
      principalComponent: round2(principalOf(last)),
      interestComponent: last.interest ? round2(amountOf(last.interest)) : null,
      remainingPrincipal: principalComplete ? round2(conversion.amount - principalPaid) : null,
      scheduledRemaining: monthlyEmi != null ? round2(monthlyEmi * remaining) : null,
      interestPaidTracked: round2(interestPaid),
      processingFees: fees.length ? round2(fees.reduce((t, f) => t + amountOf(f), 0)) : null,
      // GST on EMI interest and fees is billed as one combined row for the
      // whole statement, so it cannot be attributed to a single plan.
      taxes: null,
      status,
      transactions: rows.map(({ statementId, transactionId }) => ({ statementId, transactionId })),
      ownerIds,
      // The one person every row belongs to; null when unset, partial or mixed.
      ownerId: ownerIds.length === 1 && rows.every((r) => r.ownerId) ? ownerIds[0] : null,
    };
  });

  return {
    plans: result.sort(
      (a, b) =>
        ["ACTIVE", "NOT_SEEN", "COMPLETED"].indexOf(a.status) -
          ["ACTIVE", "NOT_SEEN", "COMPLETED"].indexOf(b.status) ||
        b.startMonth.localeCompare(a.startMonth)
    ),
    unlinkedLegs: unlinked,
  };
}

/** Totals across active plans; unknown principal is counted, never guessed. */
export function emiOutstanding(plans) {
  const active = plans.filter((p) => p.status === "ACTIVE");
  const known = active.filter((p) => p.remainingPrincipal != null);
  return {
    activeCount: active.length,
    remainingPrincipal: known.reduce((t, p) => t + p.remainingPrincipal, 0),
    principalKnownCount: known.length,
    principalUnknownCount: active.length - known.length,
    remainingInstalments: active.reduce((t, p) => t + p.remaining, 0),
    scheduledRemaining: active.reduce((t, p) => t + (p.scheduledRemaining || 0), 0),
    scheduledUnknownCount: active.filter((p) => p.scheduledRemaining == null).length,
  };
}
