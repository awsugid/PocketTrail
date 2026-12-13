// Turns a service's validation error (HTTP 400) into a form failure so the page keeps its inputs and shows the message.
import { fail, isHttpError } from '@sveltejs/kit';

export async function softFail<T>(run: () => Promise<T>) {
	try {
		return await run();
	} catch (cause) {
		if (isHttpError(cause) && cause.status === 400) return fail(400, { error: cause.body.message, pretixKind: cause.body.pretixKind ?? null });
		throw cause;
	}
}
