import type { NextRequest } from "next/server";
import { errorResponse, unexpectedError } from "@/lib/http-errors";
import {
  parseBody,
  wompiTransactionSchema,
  wompiWebhookEnvelopeSchema,
} from "@/lib/validation";
import { processWompiTransaction } from "@/lib/webhooks";
import { getWompiEventsSecret, verifyWompiWebhookSignature } from "@/lib/wompi";

export const POST = async (request: NextRequest): Promise<Response> => {
  const eventsSecret = getWompiEventsSecret();
  if (!eventsSecret) return errorResponse("SERVER_MISCONFIGURED");

  try {
    const envelope = await parseBody(request, wompiWebhookEnvelopeSchema);
    if (!envelope) return errorResponse("VALIDATION_ERROR");

    const headerChecksum = request.headers.get("x-event-checksum");
    const validSignature = verifyWompiWebhookSignature({
      payload: envelope,
      eventsSecret,
      headerChecksum,
    });
    if (!validSignature) return errorResponse("INVALID_WEBHOOK_SIGNATURE");

    if (envelope.event !== "transaction.updated") {
      return Response.json({ received: true }, { status: 200 });
    }

    const parsedTransaction = wompiTransactionSchema.safeParse(envelope.data.transaction);
    if (!parsedTransaction.success) return errorResponse("VALIDATION_ERROR");

    const result = await processWompiTransaction(parsedTransaction.data);
    if (!result.ok) return errorResponse("VALIDATION_ERROR");

    return Response.json({ received: true }, { status: 200 });
  } catch (error) {
    return unexpectedError(error);
  }
};
