import { toast } from "sonner"

import { normalizeSnapshot, parseSnapshot, savedAtKey } from "@/lib/inventory"
import { SEED_ITEMS, SEED_MOVEMENTS, STORAGE_KEY } from "@/lib/seed-data"
import type { InventorySnapshot } from "@/lib/types"

const seedSnapshot: InventorySnapshot = {
  items: SEED_ITEMS,
  movements: SEED_MOVEMENTS,
}

const listeners = new Set<() => void>()
let cached: InventorySnapshot = seedSnapshot
let loadError: string | null = null
let ready = false
let dirty = false
let hydrateStarted = false
let flushing = false
let pendingJob: InventorySnapshot | null = null
let serverSavedAt: string | null = null
let saveFailureAnnounced = false
let retryTimer: ReturnType<typeof setTimeout> | null = null

function emit() {
  listeners.forEach((listener) => listener())
}

export function subscribeInventory(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getInventorySnapshot(): InventorySnapshot {
  return cached
}

export function getServerInventorySnapshot(): InventorySnapshot {
  return seedSnapshot
}

export function getInventoryError() {
  return loadError
}

export function isInventoryReady() {
  return ready
}

export function hydrateFromServer() {
  if (typeof window === "undefined" || hydrateStarted) return
  hydrateStarted = true
  void loadFromServer()
}

export function writeInventory(next: InventorySnapshot) {
  if (!ready || loadError) return
  queue(next)
}

export function retryInventoryLoad() {
  if (typeof window === "undefined") return
  hydrateStarted = false
  ready = false
  loadError = null
  emit()
  hydrateFromServer()
}

function queue(snapshot: InventorySnapshot) {
  cached = snapshot
  dirty = true
  pendingJob = snapshot
  emit()
  void flush()
}

async function loadFromServer() {
  try {
    const remote = await fetchRemote()
    ready = true
    loadError = null
    if (!dirty && remote.imported) {
      writeInventory(remote.imported)
      return
    }
    if (!dirty) {
      cached = remote.snapshot
      window.localStorage.removeItem(STORAGE_KEY)
    } else if (!remote.pristine) {
      window.localStorage.removeItem(STORAGE_KEY)
    }
  } catch (cause) {
    ready = true
    loadError =
      cause instanceof Error ? cause.message : "Could not load inventory."
  } finally {
    emit()
  }
}

async function fetchRemote() {
  const response = await fetch("/api/inventory", { cache: "no-store" })
  if (!response.ok) throw new Error(await readError(response, "Could not load inventory."))
  const body = (await response.json()) as {
    pristine?: boolean
    savedAt?: unknown
  }
  const snapshot = normalizeSnapshot(body)
  serverSavedAt = savedAtKey(
    typeof body.savedAt === "string" ? body.savedAt : null
  )
  return {
    snapshot,
    pristine: body.pristine === true,
    imported: body.pristine === true ? readLocalSnapshot() : null,
  }
}

function readLocalSnapshot() {
  try {
    return parseSnapshot(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return null
  }
}

async function flush() {
  if (flushing) return
  flushing = true
  try {
    while (pendingJob) {
      const job = pendingJob
      pendingJob = null
      const response = await fetch("/api/inventory", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...job, savedAt: serverSavedAt }),
      })
      if (response.status === 409) {
        dirty = false
        pendingJob = null
        const message = await readError(
          response,
          "Inventory changed in another tab or window. Reload and try again."
        )
        toast.error(message)
        try {
          const remote = await fetchRemote()
          cached = remote.snapshot
          loadError = null
          saveFailureAnnounced = false
          window.localStorage.removeItem(STORAGE_KEY)
        } catch (cause) {
          loadError =
            cause instanceof Error ? cause.message : "Could not load inventory."
        }
        emit()
        return
      }
      if (!response.ok) {
        const failure = new Error(
          await readError(response, "Could not save inventory.")
        ) as Error & { retry?: boolean }
        failure.retry = response.status >= 500
        throw failure
      }
      const body = (await response.json()) as { savedAt?: unknown }
      const saved = normalizeSnapshot(body)
      serverSavedAt = savedAtKey(
        typeof body.savedAt === "string" ? body.savedAt : null
      )
      if (!pendingJob) {
        cached = saved
        loadError = null
        saveFailureAnnounced = false
        window.localStorage.removeItem(STORAGE_KEY)
        emit()
      }
    }
  } catch (cause) {
    const message =
      cause instanceof Error ? cause.message : "Could not save inventory."
    const retry =
      !(cause instanceof Error) ||
      !("retry" in cause) ||
      cause.retry !== false
    if (retry && !pendingJob) pendingJob = cached
    if (!saveFailureAnnounced) {
      saveFailureAnnounced = true
      toast.error(message)
    }
    if (retry && !retryTimer) {
      retryTimer = setTimeout(() => {
        retryTimer = null
        void flush()
      }, 1500)
    }
  } finally {
    flushing = false
    if (pendingJob && !retryTimer) void flush()
  }
}

async function readError(response: Response, fallback: string) {
  try {
    const body = (await response.json()) as { error?: unknown }
    if (typeof body.error === "string" && body.error) return body.error
  } catch {
    return fallback
  }
  return fallback
}
