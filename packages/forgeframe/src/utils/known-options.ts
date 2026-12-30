import { ForgeFrameError } from "../errors";
import { hasOwnDeclaredField } from "./own-field";

/** The number of single-character edits between two names. */
function editDistance(from: string, to: string): number {
	let previous = Array.from({ length: to.length + 1 }, (_, index) => index);
	for (let row = 1; row <= from.length; row++) {
		const current = [row];
		for (let column = 1; column <= to.length; column++) {
			current[column] = Math.min(
				(previous[column] as number) + 1,
				(current[column - 1] as number) + 1,
				(previous[column - 1] as number) +
					(from[row - 1] === to[column - 1] ? 0 : 1),
			);
		}
		previous = current;
	}
	return previous[to.length] as number;
}

/** The closest valid name, when at most a third of it differs. */
function closestName(
	name: string,
	validNames: readonly string[],
): string | undefined {
	const [closest] = validNames
		.map((valid) => ({
			valid,
			distance: editDistance(name.toLowerCase(), valid.toLowerCase()),
		}))
		.filter(({ valid, distance }) => distance <= valid.length / 3)
		.sort((a, b) => a.distance - b.distance);
	return closest?.valid;
}

/**
 * Rejects an option name the call does not know, so that a typo cannot drop a
 * safeguard and a later release can add the name without changing what an
 * existing call does. A name set to `undefined` counts as omitted.
 *
 * @param call - The public call, for the message
 * @param help - Text to end the message with
 * @throws ForgeFrameError `VALIDATION`
 * @internal
 */
export function assertKnownOptions(
	call: string,
	options: object,
	validNames: readonly string[],
	help = "",
): void {
	const unknown = Object.keys(options).find(
		(name) => !validNames.includes(name) && hasOwnDeclaredField(options, name),
	);
	if (unknown === undefined) return;
	const suggestion = closestName(unknown, validNames);
	throw new ForgeFrameError(
		"VALIDATION",
		`${call} has no option "${unknown}".${suggestion ? ` Did you mean "${suggestion}"?` : ""}${help}`,
	);
}
