import { z } from "zod";
import { Prisma } from "../generated/prisma/client.js";
import { ApiError } from "./http.js";
import type { DiscountType } from "../generated/prisma/enums.js";

/** Validates a positive monetary amount with at most 2 decimal places (paise). */
export const positiveMoneySchema = (message = "Amount must be greater than zero") =>
  z
    .number()
    .positive(message)
    .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, "Amount can have at most 2 decimal places");

/** Validates a non-negative monetary amount with at most 2 decimal places (paise). */
export const nonNegativeMoneySchema = () =>
  z
    .number()
    .nonnegative("Amount cannot be negative")
    .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, "Amount can have at most 2 decimal places");

/**
 * The one place `finalFee` is derived from `courseFee` + `discount` +
 * `discountType` — called from both account creation and the repricing route
 * in fees.ts. A PERCENT discount above 100 is rejected here rather than left
 * to produce a negative fee silently.
 */
export function computeFinalFee(courseFee: Prisma.Decimal, discount: Prisma.Decimal, discountType: DiscountType): Prisma.Decimal {
  if (discountType === "PERCENT") {
    if (discount.gt(100)) throw ApiError.badRequest("A percentage discount can't be more than 100%.");
    const off = courseFee.times(discount).dividedBy(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    return courseFee.minus(off).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  }

  const finalFee = courseFee.minus(discount).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  if (finalFee.lt(0)) throw ApiError.badRequest("Discount can't be more than the course fee");
  return finalFee;
}

/** Shared account totals math used by fees.ts, portal.ts, and students.ts. */
export function computeAccountTotals(
  installments: { amount: Prisma.Decimal; paidAmount: Prisma.Decimal; waived: boolean }[]
) {
  const zero = new Prisma.Decimal(0);
  const totalDue = installments.reduce((sum, i) => sum.plus(i.amount), zero);
  const totalPaid = installments.reduce((sum, i) => sum.plus(i.paidAmount), zero);
  const totalWaived = installments.reduce(
    (sum, i) => (i.waived ? sum.plus(i.amount.minus(i.paidAmount)) : sum),
    zero
  );
  const balance = totalDue.minus(totalPaid).minus(totalWaived);
  return { totalDue, totalPaid, totalWaived, balance };
}
