import { minifySync, type Plugin } from "vite";

/**
 * Property names that only ForgeFrame's own code reads. The build shortens
 * them, so a class can keep a clear name for a member that other classes use.
 * A member that no other class uses needs no entry: make it `#private`.
 *
 * Never list a name that a page can read or pass, that crosses to the other
 * window, or that schemas of another copy of ForgeFrame are asked for, such as
 * `_functionChecks` and the methods it has. `tests/unit/internal-names.test.ts`
 * checks the list.
 */
export const internalNames: readonly string[] = `
	_accepts _checkObject _checks _clone _default _delegatesAbsence
	_getDefaultValue _hasDefault _isReplaced _isStable _matches _nullable
	_optional _ownValidate _runnable _runnables _schema _schemas _shape _strict
	_trim _uid _validate _validateInput _validateNested _value _values _withCheck

	abandonPending abortBatch acceptReleases activeHostOrigin addTrustedOrigin
	answers applyBootstrap applySerializedProps assertActive
	assertStableRenderedOrigin attachHostWindow beforeInit bridge
	buildBodyParams buildCandidate buildUrl buildWindowName callMessageName
	canDeliverProps channelUid claimPopup
	claimedConsumerOrigin cleaned cleanup clearCallFunctions clearLocal
	clearRemote completePrerender consumerRelease consumerWindow
	createIframeElement deepest deferred destroyed earlierWork emitInitFailure
	emitPropsUpdated encodeFunction endRemoteSession enforceOrigins
	expectedOrigin exportData exportsSchema failHost finishBatch fitContent
	getBridge getHostOrigin getOpenedHostOrigin getProps getVerifiedHostOrigin
	handlers holdForRender hostHasProps hostInitialized hostRelease hostWindow
	initPromise inputProps invokeHandler isExpectedSource
	isHostConnected isRemoteSessionEnded listeners messenger needsCurrentProps
	onBootstrap onExport onGetPeers onHide onIframeRemoved onOutdatedProps
	onPageHide onPopupClose onPopupLoadingShown onPostFrameLost onReconnect
	onShow openPopup openedHostOrigin ownWork pending postReleases
	prerenderElement propDefinitions propsPipeline propsRuntime
	readCurrentProps registerCleanup registerPropsHandler rejectPending
	rejectPendingInit rejectRemoteCalls releasePopup removeLocal
	removeTrustedOrigin renderer repeatPending reportInitFailure
	requestBootstrap resetHostWindow resetLocalReferences resizeForHost
	resolveContainer resolveDimensions resolvePending resolveUrl
	resolveUrlOrigin resumeRemoteSession revalidateSchemaValues
	rollBack sendInitOnce sendPropsUpdateToHost serializePropsForHost
	serialized session setupMessageHandlers shouldSendPropsToHost sourceWin
	startBatch staticUrlTrustedOrigin submitBodyForm syncTrustedOriginForUrl
	takeCleanupTasks targetWin tasks tellWhenRestored timeoutMs transport
	unsettled untrackInstance validateComponent validateForRender
	validateTransportProps verifiedConsumerWindow verifiedHostOrigin
	waitForHost watchHostLoading wrapper
`
	.trim()
	.split(/\s+/);

/** Shortens {@link internalNames}, the same way in every file of a build. */
export function shortenInternalNames(): Plugin {
	const include = new RegExp(`^(?:${internalNames.join("|")})$`);
	let cache: Record<string, string | false> = {};
	return {
		name: "shorten-internal-names",
		buildStart() {
			cache = {};
		},
		renderChunk(code, { fileName }) {
			const result = minifySync(fileName, code, {
				module: true,
				// The build's own minifier does the rest.
				compress: false,
				mangle: false,
				sourcemap: true,
				mangleProps: { include, cache },
				// Pure annotations let a customer's bundler drop what a page leaves out.
				codegen: { removeWhitespace: false, comments: { annotation: true } },
			});
			const [error] = result.errors;
			if (error) throw new Error(error.message);
			cache = result.mangleCache ?? cache;
			return { code: result.code, map: result.map ?? null };
		},
	};
}
