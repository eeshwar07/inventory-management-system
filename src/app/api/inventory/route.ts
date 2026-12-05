import { connection } from "next/server"

import { readInventory, saveInventory } from "@/lib/db"
import {
  InventoryConflictError,
  InventoryPayloadError,
  normalizeSnapshot,
  parseSavedAt,
} from "@/lib/inventory"

export async function GET() {
  await connection()
  try {
    const { snapshot, pristine, savedAt } = await readInventory()
    return Response.json({ ...snapshot, pristine, savedAt })
  } catch (error) {
    return inventoryErrorResponse(error, "Could not load inventory.")
  }
}

export async function PUT(request: Request) {
  await connection()
  try {
    const body = await request.json()
    const snapshot = normalizeSnapshot(body)
    const saved = await saveInventory(snapshot, {
      expectedSavedAt: parseSavedAt(
        body && typeof body === "object"
          ? (body as { savedAt?: unknown }).savedAt
          : null
      ),
    })
    return Response.json({
      ...saved.snapshot,
      pristine: false,
      savedAt: saved.savedAt,
    })
  } catch (error) {
    return inventoryErrorResponse(error, "Could not save inventory.")
  }
}

function inventoryErrorResponse(error: unknown, fallback: string) {
  if (error instanceof InventoryConflictError) {
    return Response.json({ error: error.message }, { status: 409 })
  }
  if (error instanceof InventoryPayloadError || error instanceof SyntaxError) {
    return Response.json({ error: error.message }, { status: 400 })
  }
  if (error instanceof Error && error.message.includes("DATABASE_URL")) {
    return Response.json({ error: error.message }, { status: 500 })
  }
  console.error(error)
  return Response.json({ error: fallback }, { status: 500 })
}
