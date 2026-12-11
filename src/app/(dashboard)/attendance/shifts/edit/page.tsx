'use client'

/**
 * /attendance/shifts/edit?id=… — Edit Shift reuses the SAME full-page
 * five-screen Shift Creation workflow used for creating a shift. The saved
 * shift row is fetched from /api/shifts and loaded into all five screens;
 * Finish & Update PUTs the complete configuration.
 */

import { useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { FiSettings } from 'react-icons/fi'
import ShiftCreationWizard from '@/components/attendance/ShiftCreationWizard'
import { apiFetch } from '@/components/company/useCompanyData'
import { useCompanyContextStore } from '@/store/companyContextStore'

export default function EditShiftPage() {
  const router = useRouter()
  const params = useSearchParams()
  const id = params.get('id')
  const companyId = useCompanyContextStore((s) => s.effectiveCompanyId())
  const scopeQuery = useCompanyContextStore((s) => s.scopeQuery())

  const [record, setRecord] = useState<Record<string, unknown> | null | 'loading'>('loading')

  useEffect(() => {
    let alive = true
    if (!id) {
      setRecord(null)
      return
    }
    ;(async () => {
      try {
        const p = new URLSearchParams(scopeQuery())
        p.set('id', id)
        if (companyId) p.set('companyId', companyId)
        const row = (await apiFetch(`/api/shifts?${p.toString()}`)) as Record<string, unknown> & { data?: Record<string, unknown>[] }
        // GET returns the row itself (single) or { data: [...] } (list) — handle both
        const found =
          row && typeof row === 'object' && Array.isArray(row.data)
            ? row.data.find((s) => s.id === id) || null
            : (row as Record<string, unknown> | null)
        if (alive) setRecord(found)
      } catch {
        if (alive) setRecord(null)
      }
    })()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, companyId])

  if (!id) {
    return <p className="text-sm text-thb-text-secondary">Missing shift id — go back to the Shifts list and press Edit.</p>
  }

  if (record === 'loading') {
    return (
      <div className="flex items-center justify-center py-16">
        <FiSettings className="w-8 h-8 animate-spin text-emerald-400" />
      </div>
    )
  }

  if (!record) {
    return (
      <div className="thb-card p-6 text-center">
        <p className="text-sm text-thb-text-secondary">Shift not found — it may have been deleted.</p>
        <button
          onClick={() => router.push('/attendance/shifts')}
          className="mt-3 px-4 py-2 rounded-lg bg-emerald-500 text-white text-sm font-medium hover:bg-emerald-600"
        >
          Back to Shifts
        </button>
      </div>
    )
  }

  return (
    <ShiftCreationWizard
      editingRecord={record}
      onDone={() => router.push('/attendance/shifts')}
    />
  )
}
