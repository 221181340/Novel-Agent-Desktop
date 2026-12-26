import { NextResponse } from "next/server";
import { resolveSessionPath, buildSessionTranscript, getSessionEntriesAsync, getLeafId } from "@/lib/session-reader";
import { pageSessionTranscript } from "@/lib/session-history";
import { errorMessage, getRequestId, logApiError } from "@/lib/api-error";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const requestId = getRequestId(req);
  const url = new URL(req.url);
  const leafId = url.searchParams.get("leafId") ?? undefined;

  try {
    const filePath = await resolveSessionPath(id);
    if (!filePath) {
      return NextResponse.json({ error: "Session not found" }, { status: 404, headers: { "x-request-id": requestId } });
    }

    const entries = await getSessionEntriesAsync(filePath);
    const context = buildSessionTranscript(entries, leafId);

    return NextResponse.json(pageSessionTranscript(context, leafId ?? getLeafId(entries), url.searchParams));
  } catch (error) {
    logApiError({ route: "/api/sessions/[id]/context", method: "GET", requestId, error, params: { id, leafId } });
    return NextResponse.json(
      { error: errorMessage(error) },
      { status: error instanceof Error && error.message === "Invalid history pagination" ? 400 : 500, headers: { "x-request-id": requestId } }
    );
  }
}
