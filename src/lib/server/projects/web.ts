// Turns a service's validation error (HTTP 400, or 502 when Pretix is unreachable) into a form failure so the page keeps its inputs and shows the message.
import { fail, isHttpError } from '@sveltejs/kit';

export async function softFail<T>(run: () => Promise<T>) {
	try {
		return await run();
	} catch (cause) {
		if (isHttpError(cause) && (cause.status === 400 || cause.status === 502)) return fail(cause.status, { error: cause.body.message, pretixKind: cause.body.pretixKind ?? null });
		throw cause;
	}
}
