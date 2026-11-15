import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { resequenceInstallments } from "../src/routes/fees.js";

type MockInstallment = {
  id: string;
  feeAccountId: string;
  seq: number;
  dueDate: Date;
  amount: string;
  paidAmount: string;
};

function createMockTx(initialInstallments: MockInstallment[]) {
  let db = [...initialInstallments];

  const tx: any = {
    feeInstallment: {
      findMany: async ({ where, orderBy }: any) => {
        let rows = db.filter((i) => i.feeAccountId === where.feeAccountId);
        if (orderBy) {
          rows.sort((a, b) => {
            if (a.dueDate.getTime() !== b.dueDate.getTime()) {
              return a.dueDate.getTime() - b.dueDate.getTime();
            }
            return a.seq - b.seq;
          });
        }
        return rows.map((r) => ({ ...r }));
      },
      update: async ({ where, data }: any) => {
        const item = db.find((i) => i.id === where.id);
        if (!item) throw new Error("Not found");
        // Check unique constraint violation if positive seq already exists for another item
        if (data.seq !== undefined && data.seq > 0) {
          const duplicate = db.find(
            (i) => i.feeAccountId === item.feeAccountId && i.id !== item.id && i.seq === data.seq
          );
          if (duplicate) {
            throw new Error(`Unique constraint violation: feeAccountId=${item.feeAccountId}, seq=${data.seq}`);
          }
        }
        if (data.seq !== undefined) item.seq = data.seq;
        if (data.amount !== undefined) item.amount = data.amount;
        return { ...item };
      },
      delete: async ({ where }: any) => {
        db = db.filter((i) => i.id !== where.id);
      },
    },
    _getDb: () => db,
  };

  return tx;
}

test("resequenceInstallments closes gaps cleanly without violating unique constraints", async () => {
  const initial: MockInstallment[] = [
    { id: "inst-1", feeAccountId: "acc-1", seq: 1, dueDate: new Date("2026-11-11"), amount: "10000", paidAmount: "10000" },
    { id: "inst-2", feeAccountId: "acc-1", seq: 2, dueDate: new Date("2026-12-11"), amount: "10000", paidAmount: "10000" },
    // seq 3 was deleted
    { id: "inst-4", feeAccountId: "acc-1", seq: 4, dueDate: new Date("2027-02-11"), amount: "10000", paidAmount: "10000" },
  ];

  const tx = createMockTx(initial);
  await resequenceInstallments(tx, "acc-1");

  const finalInstallments = tx._getDb();
  assert.equal(finalInstallments.length, 3);
  assert.deepEqual(
    finalInstallments.map((i: MockInstallment) => ({ id: i.id, seq: i.seq })),
    [
      { id: "inst-1", seq: 1 },
      { id: "inst-2", seq: 2 },
      { id: "inst-4", seq: 3 },
    ]
  );
});

test("simulated 30k plan in 5 installments (5k, 7k, 6k, 6k, 6k) paid with three 10k payments", async () => {
  // Plan setup: 5 installments (5-7-6-6-6)
  const tx = createMockTx([
    { id: "inst-1", feeAccountId: "acc-1", seq: 1, dueDate: new Date("2026-11-11"), amount: "5000", paidAmount: "0" },
    { id: "inst-2", feeAccountId: "acc-1", seq: 2, dueDate: new Date("2026-12-11"), amount: "7000", paidAmount: "0" },
    { id: "inst-3", feeAccountId: "acc-1", seq: 3, dueDate: new Date("2027-01-11"), amount: "6000", paidAmount: "0" },
    { id: "inst-4", feeAccountId: "acc-1", seq: 4, dueDate: new Date("2027-02-11"), amount: "6000", paidAmount: "0" },
    { id: "inst-5", feeAccountId: "acc-1", seq: 5, dueDate: new Date("2027-03-11"), amount: "6000", paidAmount: "0" },
  ]);

  // Payment 1: 10,000 paid against installment #1
  // Target #1 (5,000) is paid 10,000 -> overshoot 5,000
  // Absorbed by #2: 7,000 - 5,000 = 2,000
  const db1 = tx._getDb();
  db1[0].paidAmount = "10000";
  db1[0].amount = "10000";
  db1[1].amount = "2000";
  // No deletion needed in payment 1
  assert.equal(tx._getDb().length, 5);

  // Payment 2: 10,000 paid against installment #2
  // Target #2 (2,000) is paid 10,000 -> overshoot 8,000
  // Next is #3 (6,000): fully absorbed -> DELETED
  // Remaining overshoot: 8,000 - 6,000 = 2,000
  // Next is #4 (6,000): reduced by 2,000 to 4,000
  db1[1].paidAmount = "10000";
  db1[1].amount = "10000";
  await tx.feeInstallment.delete({ where: { id: "inst-3" } });
  const inst4 = tx._getDb().find((i: MockInstallment) => i.id === "inst-4");
  inst4.amount = "4000";

  // Resequence after payment 2 deletion
  await resequenceInstallments(tx, "acc-1");
  const postPayment2 = tx._getDb();
  assert.equal(postPayment2.length, 4);
  assert.deepEqual(
    postPayment2.map((i: MockInstallment) => ({ id: i.id, seq: i.seq, amount: i.amount })),
    [
      { id: "inst-1", seq: 1, amount: "10000" },
      { id: "inst-2", seq: 2, amount: "10000" },
      { id: "inst-4", seq: 3, amount: "4000" }, // Formerly seq 4, now contiguous seq 3!
      { id: "inst-5", seq: 4, amount: "6000" }, // Formerly seq 5, now contiguous seq 4!
    ]
  );

  // Payment 3: 10,000 paid against current installment #3 (inst-4, amount 4,000)
  // Target #3 is paid 10,000 -> overshoot 6,000
  // Next is current #4 (inst-5, amount 6,000): fully absorbed -> DELETED
  postPayment2[2].paidAmount = "10000";
  postPayment2[2].amount = "10000";
  await tx.feeInstallment.delete({ where: { id: "inst-5" } });

  // Resequence after payment 3 deletion
  await resequenceInstallments(tx, "acc-1");
  const postPayment3 = tx._getDb();
  assert.equal(postPayment3.length, 3);
  assert.deepEqual(
    postPayment3.map((i: MockInstallment) => ({ id: i.id, seq: i.seq, amount: i.amount, paidAmount: i.paidAmount })),
    [
      { id: "inst-1", seq: 1, amount: "10000", paidAmount: "10000" },
      { id: "inst-2", seq: 2, amount: "10000", paidAmount: "10000" },
      { id: "inst-4", seq: 3, amount: "10000", paidAmount: "10000" },
    ]
  );

  // Exactly 3 installments, numbered 1, 2, 3! All paid in full (30,000 total)!
  const totalPaid = postPayment3.reduce((sum: number, i: MockInstallment) => sum + Number(i.paidAmount), 0);
  assert.equal(totalPaid, 30000);
});
