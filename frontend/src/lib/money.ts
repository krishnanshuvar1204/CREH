// Deposits are charged in INR (Razorpay). Whole rupees are shown without decimals.
export const inr = (value: number | string | null | undefined): string => {
  const n = Number(value ?? 0);
  return `₹${Number.isInteger(n) ? n : n.toFixed(2)}`;
};

// A deposit amount from the API (decimal string or number), or 0 when there is none.
export const depositOf = (value: number | string | null | undefined): number => Number(value ?? 0) || 0;
