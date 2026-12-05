import { connection } from "next/server"

const DISABLED = {
  error: "Inventory reset is disabled.",
}

function disabled() {
  return Response.json(DISABLED, { status: 403 })
}

export async function GET() {
  await connection()
  return disabled()
}

export async function POST() {
  await connection()
  return disabled()
}

export async function PUT() {
  await connection()
  return disabled()
}

export async function DELETE() {
  await connection()
  return disabled()
}
