import { describe, it, expect } from "vitest";
import {
  annotateTransactions,
  buildEmiPlans,
  classifyTransaction,
  countsTowardOwner,
  emiOutstanding,
  needsOwner,
  portfolioPosition,
  spendAmount,
  spendingSummary,
  billShares,
  statementPosition,
  EMI_CONVERSION,
  EMI_INTEREST,
  EMI_PRINCIPAL,
  PURCHASE,
  PAYMENT,
  REFUND_CREDIT,
  TAX,
  ANNUAL_FEE,
  PROCESSING_FEE,
  OTHER_CHARGE,
} from "./cardLedger";

const row = (statementId, id, fields) => ({
  statementId,
  transactionId: id,
  cardId: statementId.replace(/_\d{4}-\d{2}$/, ""),
  statementMonth: statementId.slice(-7),
  ...fields,
});

// The real November 2026 BPCL SBI rows, as stored before this change (no
// isCredit field, the conversion typed EMI). Owners are placeholders.
const SBI = "sbi_2026-11";
const sbiNovLegacy = [
  row(SBI, "a1", { transactionDate: "2026-10-08", description: "AMAZON IN", merchant: "amazon", amount: 199, transactionType: "CREDIT", isEMI: false }),
  row(SBI, "a2", { transactionDate: "2026-10-08", description: "#AMAZON IN", merchant: "amazon", amount: 79056.52, transactionType: "PURCHASE", isEMI: false }),
  row(SBI, "a3", { transactionDate: "2026-10-08", description: "AMAZON IN", merchant: "amazon", amount: 78857.52, transactionType: "CREDIT", isEMI: false }),
  row(SBI, "a4", { transactionDate: "2026-10-11", description: "MERCHANT EMI PROC FEE (EXCL TAX 12.42)", merchant: "merchant emi proc fee excl tax 12 42", amount: 69, transactionType: "FEE", isEMI: true }),
  row(SBI, "a5", { transactionDate: "2026-10-11", description: "TRANSFER TO MERCHANT EMI", merchant: "transfer to merchant emi", amount: 79056.52, transactionType: "EMI", isEMI: true }),
  row(SBI, "a6", { transactionDate: "2026-10-25", description: "FUEL SURCHARGE WAIVER EXCL TAX", merchant: "fuel surcharge waiver excl tax", amount: 20, transactionType: "CREDIT", isEMI: false }),
  row(SBI, "a7", { transactionDate: "2026-10-25", description: "R S ENERGY HUB 7101583 IN", merchant: "r s energy hub", amount: 2020, transactionType: "PURCHASE", isEMI: false, ownerId: "me" }),
  row(SBI, "a8", { transactionDate: "2026-10-27", description: "PAYMENT RECEIVED 000000000EKT5TE820RGRZM", merchant: "payment received", amount: 108725, transactionType: "PAYMENT", isEMI: false }),
  row(SBI, "a9", { transactionDate: "2026-10-29", description: "KINDER HOSPITAL KOCHI IN", merchant: "kinder hospital kochi", amount: 3050, transactionType: "PURCHASE", isEMI: false, ownerId: "me" }),
  row(SBI, "b1", { transactionDate: "2026-11-07", description: "INTEREST ON EMI", merchant: "interest on emi", amount: 1791.93, transactionType: "INTEREST", isEMI: true, ownerId: "partner" }),
  row(SBI, "b2", { transactionDate: "2026-11-07", description: "FP EMI 01/09(EXCL TAX 322.55)", merchant: "fp emi 01 09 excl tax 322 55", amount: 10089.9, transactionType: "EMI", isEMI: true, emiNumber: 1, emiTenure: 9 }),
  row(SBI, "b3", { transactionDate: "2026-11-07", description: "IGST DB @ 18.00%", merchant: "igst db 18 00", amount: 604.79, transactionType: "FEE", isEMI: false, ownerId: "me" }),
  row(SBI, "b4", { transactionDate: "2026-11-07", description: "ANNUAL FEE CHARGED (EXCL TAX 269.82)", merchant: "annual fee charged excl tax 269 82", amount: 1499, transactionType: "FEE", isEMI: false }),
];

// The same statement after a re-sync with the fixed parser.
const sbiNovResynced = sbiNovLegacy.map((t) => {
  if (t.transactionId === "a5") return { ...t, transactionType: "EMI_CONVERSION", isCredit: false };
  if (t.transactionId === "b2") return { ...t, emiIncludesInterest: true, isCredit: false };
  return { ...t, isCredit: ["CREDIT", "PAYMENT", "REFUND"].includes(t.transactionType) };
});

const byId = (rows) => Object.fromEntries(rows.map((t) => [t.transactionId, t]));

describe("a purchase converted to EMI", () => {
  const rows = byId(annotateTransactions(sbiNovLegacy));

  it("links the purchase, its reversal credits and the booking row", () => {
    expect(rows.a2.emiLink.role).toBe("ORIGINAL_PURCHASE");
    expect(rows.a5.emiLink.role).toBe("BOOKING");
    expect(rows.a1.emiLink.role).toBe("REVERSAL");
    expect(rows.a3.emiLink.role).toBe("REVERSAL");
    const groups = new Set([rows.a1, rows.a2, rows.a3, rows.a5].map((t) => t.emiLink.groupId));
    expect(groups.size).toBe(1);
  });

  it("counts the original purchase once and the conversion not at all", () => {
    expect(rows.a2.classification).toBe(PURCHASE);
    expect(spendAmount(rows.a2)).toBe(79056.52);
    for (const id of ["a1", "a3", "a5"]) {
      expect(rows[id].classification).toBe(EMI_CONVERSION);
      expect(spendAmount(rows[id])).toBe(0);
    }
  });

  it("keeps the instalment principal out of spending", () => {
    expect(rows.b2.classification).toBe(EMI_PRINCIPAL);
    expect(spendAmount(rows.b2)).toBe(0);
  });

  it("counts EMI interest, fees and GST as spending", () => {
    expect(rows.b1.classification).toBe(EMI_INTEREST);
    expect(rows.a4.classification).toBe(PROCESSING_FEE);
    expect(rows.b3.classification).toBe(TAX);
    expect(rows.b4.classification).toBe(ANNUAL_FEE);
    for (const id of ["b1", "a4", "b3", "b4"]) expect(spendAmount(rows[id])).toBeGreaterThan(0);
  });

  it("gives the statement's true spending", () => {
    const s = spendingSummary(Object.values(rows));
    // 79,056.52 + 2,020 + 3,050 purchases, −20 waiver,
    // + 1,791.93 interest + 69 + 1,499 fees + 604.79 GST.
    expect(s.total).toBeCloseTo(88071.24, 2);
    expect(s.purchases).toBeCloseTo(84126.52, 2);
    expect(s.interest).toBeCloseTo(1791.93, 2);
    expect(s.fees).toBeCloseTo(1568, 2);
    expect(s.taxes).toBeCloseTo(604.79, 2);
    expect(s.costOfCredit).toBeCloseTo(3964.72, 2);
  });

  it("matches the bank's own purchases and fees figures", () => {
    // The statement prints Purchases/Debits 84,126.52 and Fees, Taxes &
    // Interest 3,964.72 — the same split, from independent data.
    const s = spendingSummary(annotateTransactions(sbiNovResynced));
    expect(s.purchases).toBeCloseTo(84126.52, 2);
    expect(s.costOfCredit).toBeCloseTo(3964.72, 2);
  });

  it("gives the same result before and after a re-sync", () => {
    const legacy = spendingSummary(annotateTransactions(sbiNovLegacy)).total;
    const resynced = spendingSummary(annotateTransactions(sbiNovResynced)).total;
    expect(resynced).toBeCloseTo(legacy, 2);
  });

  it("does not ask for an owner on conversion rows or payments", () => {
    expect(needsOwner(rows.a5)).toBe(false);
    expect(needsOwner(rows.a3)).toBe(false);
    expect(needsOwner(rows.a8)).toBe(false);
    expect(countsTowardOwner(rows.a5)).toBe(false);
  });

  it("refuses to link when two purchases could have been converted", () => {
    const twin = row(SBI, "z1", { ...sbiNovLegacy[1], transactionId: "z1", transactionDate: "2026-10-09" });
    const linked = byId(annotateTransactions([...sbiNovLegacy, twin]));
    expect(linked.a2.emiLink).toBeNull();
    expect(linked.z1.emiLink).toBeNull();
    // The booking row is still never spending.
    expect(spendAmount(linked.a5)).toBe(0);
  });
});

describe("a conversion printed as a credit (Kotak)", () => {
  const K = "kotak_2026-06";
  const rows = byId(
    annotateTransactions([
      row(K, "k1", { transactionDate: "2026-06-11", description: "IDIGIT Cochin IN (Convert To EMI) Hardware", merchant: "idigit cochin convert to emi", amount: 45100, transactionType: "PURCHASE", isEMI: false }),
      row(K, "k2", { transactionDate: "2026-06-15", description: "EMI CONV IDIGIT C(018)", merchant: "emi conv idigit c 018", amount: 45100, transactionType: "CREDIT", isEMI: false }),
      row(K, "k3", { transactionDate: "2026-06-15", description: "EMI PRIN FOR IDIGIT (001/018)", merchant: "emi prin for idigit", amount: 2233.49, transactionType: "EMI", isEMI: true, emiNumber: 1, emiTenure: 18 }),
      row(K, "k4", { transactionDate: "2026-06-15", description: "EMI INT-IDIGIT (001/018)", merchant: "emi int idigit", amount: 601.33, transactionType: "INTEREST", isEMI: true, emiNumber: 1, emiTenure: 18 }),
      row(K, "k5", { transactionDate: "2026-06-15", description: "EMI FEE FOR IDIGIT(018)", merchant: "emi fee for idigit", amount: 249, transactionType: "FEE", isEMI: true }),
    ])
  );

  it("is not a refund of the purchase", () => {
    expect(rows.k2.classification).toBe(EMI_CONVERSION);
    expect(rows.k1.emiLink.role).toBe("ORIGINAL_PURCHASE");
    expect(spendingSummary(Object.values(rows)).total).toBeCloseTo(45100 + 601.33 + 249, 2);
  });

  it("builds the plan with only what the statement proves", () => {
    const { plans } = buildEmiPlans(Object.values(rows));
    expect(plans).toHaveLength(1);
    const [plan] = plans;
    expect(plan.originalAmount).toBe(45100);
    expect(plan.conversionDate).toBe("2026-06-15");
    expect([plan.paid, plan.tenure, plan.remaining]).toEqual([1, 18, 17]);
    expect(plan.principalComponent).toBe(2233.49);
    expect(plan.interestComponent).toBe(601.33);
    expect(plan.monthlyEmi).toBeCloseTo(2834.82, 2);
    expect(plan.remainingPrincipal).toBeCloseTo(45100 - 2233.49, 2);
    expect(plan.processingFees).toBe(249);
    expect(plan.taxes).toBeNull();
  });
});

describe("EMI plan tracking for the SBI instalment", () => {
  it("says FP EMI 01/09 is instalment 1 of 9", () => {
    const { plans } = buildEmiPlans(annotateTransactions(sbiNovLegacy));
    const [plan] = plans;
    expect([plan.paid, plan.tenure, plan.remaining]).toEqual([1, 9, 8]);
    expect(plan.originalAmount).toBe(79056.52);
    expect(plan.merchant).toBe("AMAZON IN");
    expect(plan.interestComponent).toBe(1791.93);
  });

  it("leaves principal unknown while the instalment basis is unknown", () => {
    const [plan] = buildEmiPlans(annotateTransactions(sbiNovLegacy)).plans;
    expect(plan.principalComponent).toBeNull();
    expect(plan.remainingPrincipal).toBeNull();
    expect(plan.monthlyEmi).toBeNull();
    expect(emiOutstanding([plan]).principalUnknownCount).toBe(1);
  });

  it("derives principal once the statement says the instalment includes interest", () => {
    const [plan] = buildEmiPlans(annotateTransactions(sbiNovResynced)).plans;
    expect(plan.monthlyEmi).toBe(10089.9);
    expect(plan.principalComponent).toBeCloseTo(8297.97, 2);
    // Agrees with the bank: Total Outstanding 9,014.41 − Total Amount Due
    // (−61,744) = 70,758.41 not yet billed.
    expect(plan.remainingPrincipal).toBeCloseTo(70758.55, 2);
    expect(plan.scheduledRemaining).toBeCloseTo(8 * 10089.9, 2);
  });
});

describe("EMI plans as of a month", () => {
  const legs = (month, n) => [
    row(`kotak_${month}`, `p${n}`, { transactionDate: `${month}-15`, description: `EMI PRIN FOR IDIGIT (00${n}/003)`, amount: 1000 + n, transactionType: "EMI", isEMI: true, emiNumber: n, emiTenure: 3 }),
    row(`kotak_${month}`, `i${n}`, { transactionDate: `${month}-15`, description: `EMI INT-IDIGIT (00${n}/003)`, amount: 100 - n, transactionType: "INTEREST", isEMI: true, emiNumber: n, emiTenure: 3 }),
  ];
  const rows = annotateTransactions([...legs("2026-06", 1), ...legs("2026-07", 2), ...legs("2026-08", 3)]);
  const at = (month) => buildEmiPlans(rows, month).plans;

  it("ignores statements after that month", () => {
    const [june] = at("2026-06");
    expect([june.paid, june.remaining, june.status]).toEqual([1, 2, "ACTIVE"]);
    expect(june.monthlyEmi).toBe(1100);
    expect(june.interestPaidTracked).toBe(99);
    const [july] = at("2026-07");
    expect([july.paid, july.remaining]).toEqual([2, 1]);
    expect(july.interestPaidTracked).toBe(197);
    expect(emiOutstanding(at("2026-07")).remainingInstalments).toBe(1);
    expect(at("2026-08")[0].status).toBe("COMPLETED");
  });

  it("reports the plan's rows and the owner they share", () => {
    const owned = (pick) => buildEmiPlans(rows.map((r) => ({ ...r, ownerId: pick(r) }))).plans[0];
    expect(owned(() => null)).toMatchObject({ ownerId: null, ownerIds: [] });
    expect(owned(() => "me").ownerId).toBe("me");
    expect(owned((r) => (r.transactionId === "p1" ? "me" : null))).toMatchObject({ ownerId: null, ownerIds: ["me"] });
    expect(owned((r) => (r.transactionId === "p1" ? "me" : "partner")).ownerIds).toHaveLength(2);
    expect(at("2026-06")[0].transactions).toHaveLength(2);
    expect(buildEmiPlans(rows).plans[0].transactions).toHaveLength(6);
  });

  it("has no plan before the first instalment, and carries the last one forward", () => {
    expect(at("2026-05")).toHaveLength(0);
    expect(at("2026-12")[0].paid).toBe(3);
  });
});

describe("statement position", () => {
  const sbi = {
    cardId: "sbi",
    totalAmount: -61744,
    minimumDue: 0,
    dueDate: "2026-11-27",
    totalOutstanding: 9014.41,
  };
  const icici = { cardId: "icici", totalAmount: 5270.63, minimumDue: 3050, dueDate: "2026-12-01", totalOutstanding: 5270.63 };

  it("keeps a negative amount due negative and calls it a credit balance", () => {
    const p = statementPosition(sbi);
    expect(p.amountDue).toBe(-61744);
    expect(p.isCreditBalance).toBe(true);
    expect(p.creditBalance).toBe(61744);
    expect(p.payableNow).toBe(0);
    expect(p.minimumDue).toBe(0);
  });

  it("keeps total outstanding separate from amount due", () => {
    const p = statementPosition(sbi);
    expect(p.totalOutstanding).toBe(9014.41);
    expect(p.notYetBilled).toBeCloseTo(70758.41, 2);
  });

  it("never nets one card's credit balance against another card's bill", () => {
    const p = portfolioPosition([sbi, icici]);
    expect(p.payableNow).toBeCloseTo(5270.63, 2);
    expect(p.creditBalance).toBe(61744);
    expect(p.minimumDue).toBe(3050);
    expect(p.nextDueDate).toBe("2026-12-01"); // SBI has nothing to pay
    expect(p.creditBalanceCards).toEqual(["sbi"]);
  });

  it("reads statements stored without total outstanding", () => {
    const p = statementPosition({ totalAmount: 4825, minimumDue: 500 });
    expect(p.totalOutstanding).toBeNull();
    expect(p.notYetBilled).toBeNull();
  });
});

describe("payments, refunds and credits", () => {
  const M = "card_2026-08";
  const rows = annotateTransactions([
    row(M, "p1", { transactionDate: "2026-08-01", description: "SWIGGY", merchant: "swiggy", amount: 827, transactionType: "PURCHASE", ownerId: "me" }),
    row(M, "p2", { transactionDate: "2026-08-02", description: "SWIGGY", merchant: "swiggy", amount: 827, transactionType: "CREDIT" }),
    row(M, "p3", { transactionDate: "2026-08-03", description: "PAYMENT RECEIVED", merchant: "payment received", amount: 5000, transactionType: "PAYMENT" }),
    row(M, "p4", { transactionDate: "2026-08-04", description: "AMAZON REFUND", merchant: "amazon refund", amount: 300, transactionType: "REFUND", ownerId: "me" }),
    row(M, "p5", { transactionDate: "2026-08-05", description: "LATE PAYMENT FEE", merchant: "late payment fee", amount: 500, transactionType: "FEE" }),
  ]);
  const s = spendingSummary(rows, "__u__");

  it("treats a card payment as neither income nor spending", () => {
    expect(classifyTransaction(rows[2])).toBe(PAYMENT);
    expect(spendAmount(rows[2])).toBe(0);
    expect(s.payments).toBe(5000);
  });

  it("lets refunds and credits reduce spending", () => {
    expect(rows[1].classification).toBe(REFUND_CREDIT);
    expect(rows[3].classification).toBe(REFUND_CREDIT);
    expect(rows[4].classification).toBe(OTHER_CHARGE);
    expect(s.total).toBe(827 - 827 - 300 + 500);
  });

  it("keeps the owner totals consistent with the month total", () => {
    const ownerSum = Object.values(s.byOwner).reduce((a, b) => a + b, 0);
    expect(ownerSum + s.unattributedCredits).toBeCloseTo(s.total + s.emiPrincipalBilled, 2);
    expect(s.byOwner.me).toBe(827 - 300);
  });
});

describe("classification", () => {
  const base = { statementId: "x_2026-01", transactionId: "t", cardId: "x", statementMonth: "2026-01" };

  it("does not read '(EXCL TAX …)' as a tax row", () => {
    expect(classifyTransaction({ ...base, description: "MERCHANT EMI PROC FEE (EXCL TAX 12.42)", transactionType: "FEE", isEMI: true })).toBe(PROCESSING_FEE);
  });

  it("treats a purchase carrying an EMI offer tag as a purchase", () => {
    expect(classifyTransaction({ ...base, description: "UPI-GMRL GRO UP IN 103 EMI / PERSONAL LOAN ON", transactionType: "EMI", isEMI: true })).toBe(PURCHASE);
    expect(classifyTransaction({ ...base, description: "LULU (Convert To EMI) Grocery", transactionType: "PURCHASE" })).toBe(PURCHASE);
  });

  it("uses the stored direction when there is one", () => {
    expect(classifyTransaction({ ...base, description: "STORE", transactionType: "PURCHASE", isCredit: true })).toBe(REFUND_CREDIT);
  });
});

describe("card payments stored as credits by older imports", () => {
  const H = "hdfc_2026-11";
  const K = "kotak_2026-11";
  const statements = [
    { cardId: "hdfc", statementMonth: "2026-10", totalAmount: 1861 },
    { cardId: "kotak", statementMonth: "2026-10", totalAmount: 34442.51 },
  ];
  const rows = byId(
    annotateTransactions(
      [
        row(H, "h1", { transactionDate: "2026-11-02", description: "CC PAYMENT 283630916329 PayZapp (Ref# 00000000001102021490753)", merchant: "cc payment payzapp ref", amount: 1861, transactionType: "CREDIT" }),
        row(H, "h2", { transactionDate: "2026-11-03", description: "10% Swiggy CashBack", merchant: "10 swiggy cashback", amount: 55.3, transactionType: "CREDIT" }),
        row(K, "k1", { transactionDate: "2026-11-04", description: "MB2CC/UPI/630892688936", merchant: "mb2cc upi", amount: 34442.51, transactionType: "CREDIT" }),
        // Same amount as last bill, no payment wording: still a payment.
        row(K, "k2", { transactionDate: "2026-11-05", description: "UPI/987654321", merchant: "upi", amount: 34442.51, transactionType: "CREDIT" }),
      ],
      statements
    )
  );

  it("recognises payment wording", () => {
    expect(rows.h1.classification).toBe(PAYMENT);
    expect(rows.k1.classification).toBe(PAYMENT);
  });

  it("recognises a credit that pays off the previous bill exactly", () => {
    expect(rows.k2.classification).toBe(PAYMENT);
  });

  it("keeps cashback as a credit that reduces spending", () => {
    expect(rows.h2.classification).toBe(REFUND_CREDIT);
    expect(spendAmount(rows.h2)).toBe(-55.3);
  });

  it("never lets a payment reduce spending", () => {
    for (const id of ["h1", "k1", "k2"]) expect(spendAmount(rows[id])).toBe(0);
  });
});

describe("per-person share includes EMI instalments", () => {
  const M = "icici_2026-11";
  const rows = annotateTransactions([
    row(M, "e1", { transactionDate: "2026-10-13", description: "Principal Amount Amortization - <21/24>IND*AMAZON", amount: 2728.1, transactionType: "EMI", isEMI: true, emiNumber: 21, emiTenure: 24, ownerId: "jithin" }),
    row(M, "e2", { transactionDate: "2026-10-13", description: "Interest Amount Amortization -", amount: 167.4, transactionType: "INTEREST", isEMI: true, ownerId: "jithin" }),
    row(M, "e3", { transactionDate: "2026-10-13", description: "IGST-CI@18%", amount: 30.13, transactionType: "FEE", ownerId: "jithin" }),
  ]);
  const s = spendingSummary(rows, "__u__");

  it("keeps principal out of spending but in the person's share", () => {
    expect(s.total).toBeCloseTo(167.4 + 30.13, 2);
    expect(s.byOwner.jithin).toBeCloseTo(2728.1 + 167.4 + 30.13, 2);
  });
});

describe("bill shares add up to the amount due", () => {
  const M = "icici_2026-11";
  const charges = [
    row(M, "e1", { transactionDate: "2026-10-13", description: "Principal Amount Amortization - <21/24>IND*AMAZON", amount: 2728.1, transactionType: "EMI", isEMI: true, emiNumber: 21, emiTenure: 24, ownerId: "jithin" }),
    row(M, "e2", { transactionDate: "2026-10-13", description: "Interest Amount Amortization -", amount: 167.4, transactionType: "INTEREST", isEMI: true, ownerId: "jithin" }),
    row(M, "e3", { transactionDate: "2026-10-13", description: "IGST-CI@18%", amount: 30.13, transactionType: "FEE", ownerId: "jithin" }),
    row(M, "b1", { transactionDate: "2026-10-23", description: "AMAZON PAY IN E COMMERC", amount: 744, transactionType: "PURCHASE", ownerId: "me" }),
    row(M, "b2", { transactionDate: "2026-11-03", description: "AMAZON PAY IN GROCERY", amount: 373, transactionType: "PURCHASE", ownerId: "me" }),
    row(M, "b3", { transactionDate: "2026-11-03", description: "AMAZON PAY IN GROCERY", amount: 1228, transactionType: "PURCHASE", ownerId: "me" }),
    row(M, "c1", { transactionDate: "2026-10-24", description: "AMAZON PAY IN E COMMERC", amount: 298, transactionType: "CREDIT", ownerId: "me" }),
  ];

  it("spends a credit on the previous bill's unpaid part first", () => {
    const rows = annotateTransactions([
      ...charges,
      row(M, "p1", { transactionDate: "2026-10-29", description: "INFINITY PAYMENT RECEIVED, THANK YOU", amount: 7979.44, transactionType: "PAYMENT" }),
    ]);
    const s = billShares(rows, { previousBalance: 8277.44 }, "__u__");
    expect(s.byOwner.jithin).toBeCloseTo(2925.63, 2);
    expect(s.byOwner.me).toBeCloseTo(2345, 2);
    expect(s.carried).toBe(0);
  });

  it("lets a credit reduce its owner's share when the last bill was paid in full", () => {
    const rows = annotateTransactions([
      ...charges,
      row(M, "p1", { transactionDate: "2026-10-29", description: "INFINITY PAYMENT RECEIVED, THANK YOU", amount: 8277.44, transactionType: "PAYMENT" }),
    ]);
    const s = billShares(rows, { previousBalance: 8277.44 }, "__u__");
    expect(s.byOwner.me).toBeCloseTo(2345 - 298, 2);
  });
});

describe("SBI instalments that already hold their interest", () => {
  const M = "sbi_2026-11";
  const rows = annotateTransactions([
    row(M, "f1", { transactionDate: "2026-11-07", description: "FP EMI 01/09(EXCL TAX 322.55)", amount: 10089.9, transactionType: "EMI", isEMI: true, ownerId: "me" }),
    row(M, "f2", { transactionDate: "2026-11-07", description: "INTEREST ON EMI", amount: 1791.93, transactionType: "INTEREST", isEMI: true, ownerId: "me" }),
    row(M, "f3", { transactionDate: "2026-10-27", description: "PAYMENT RECEIVED 000000000EKT5TE820RGRZM", amount: 108725, transactionType: "PAYMENT" }),
  ]);

  it("bills the interest once", () => {
    const s = spendingSummary(rows, "__u__");
    expect(s.emiPrincipalBilled).toBeCloseTo(10089.9 - 1791.93, 2);
    expect(s.byOwner.me).toBeCloseTo(10089.9, 2);
  });

  it("splits against last month's amount due, not the balance with unbilled EMI", () => {
    const s = billShares(rows, { previousBalance: 190000 }, "__u__", { totalAmount: 108725 });
    expect(s.byOwner.me).toBeCloseTo(10089.9, 2);
    expect(s.carried).toBe(0);
  });
});

