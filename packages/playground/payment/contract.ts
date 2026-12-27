import { type PropsDefinition, prop } from "forgeframe";

/** Receipt metadata returned by Harbor Pay; full card inputs stay in the host. */
export interface DemoReceipt {
	invoiceId: string;
	transactionId: string;
	/** Total in nonnegative safe-integer AUD cents, matching the consumer's invoice. */
	amountCents: number;
	/** Valid ISO timestamp with timezone and up to millisecond precision. */
	paidAt: string;
	/** Exactly four decimal digits; never the full card number. */
	lastFour: string;
}

/** `decline` rejects the first valid attempt and approves a retry in that window. */
export type DemoOutcome = "success" | "decline";
export type PaymentResult =
	| { status: "approved"; receipt: DemoReceipt }
	| { status: "declined"; invoiceId: string };

/** Merchant acknowledgement returned across the remote callback bridge. */
export interface PaymentAcknowledgement {
	invoiceId: string;
	status: "recorded" | "declined";
}

/**
 * Application props passed from Pip Veterinary to the Harbor Pay host.
 *
 * @remarks
 * Both applications use {@link paymentProps} to validate props and callback
 * callability. Function schemas do not validate invocation arguments; the
 * merchant validates the complete result before committing a receipt. Local
 * callbacks use their ordinary return types here; `RemoteValue<PaymentProps>`
 * presents them as asynchronous remote functions. The host validates the returned
 * acknowledgement status and invoice before confirming a decline or approving
 * and closing.
 * No card number, expiry or CVC is delivered to the consumer.
 */
export interface PaymentProps {
	invoiceId: string;
	/** Invoice total in nonnegative safe-integer AUD cents; validated on both sides. */
	amountCents: number;
	customer: string;
	outcome: DemoOutcome;
	/** Invoked by the host after verified initialization and form mounting. */
	onReady: () => void;
	/**
	 * Reports an attempt to the consumer, which validates and records its result.
	 * A remote rejection leaves the host open with recovery guidance.
	 */
	onResult: (result: PaymentResult) => PaymentAcknowledgement;
}

/** Shared runtime schemas; callbacks travel through ForgeFrame's function bridge. */
export const paymentProps = {
	invoiceId: prop.string(),
	amountCents: prop.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
	customer: prop.string(),
	outcome: prop.enum(["success", "decline"]),
	onReady: prop.function<PaymentProps["onReady"]>(),
	onResult: prop.function<PaymentProps["onResult"]>(),
} satisfies PropsDefinition<PaymentProps>;

/** Formats a supplied cent amount for the AUD invoices and payment form. */
export function formatMoney(cents: number): string {
	return new Intl.NumberFormat("en-AU", {
		style: "currency",
		currency: "AUD",
	}).format(cents / 100);
}
