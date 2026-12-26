/**
 * The validation types of `@standard-schema/spec` 1.x, restated without
 * ForgeFrame's additions, so fixtures can check assignability to the official
 * contract without a dependency.
 */

interface PathSegment {
	readonly key: PropertyKey;
}

interface Issue {
	readonly message: string;
	readonly path?: ReadonlyArray<PropertyKey | PathSegment> | undefined;
}

type Result<Output> =
	| { readonly value: Output; readonly issues?: undefined }
	| { readonly issues: ReadonlyArray<Issue> };

export interface OfficialStandardSchemaV1<Input = unknown, Output = Input> {
	readonly "~standard": {
		readonly version: 1;
		readonly vendor: string;
		readonly types?:
			| { readonly input: Input; readonly output: Output }
			| undefined;
		readonly validate: (
			value: unknown,
			options?:
				| { readonly libraryOptions?: Record<string, unknown> | undefined }
				| undefined,
		) => Result<Output> | Promise<Result<Output>>;
	};
}
