'use client'

/** Edit Assignment — loads the record via GET /api/shift-assignments?id= and
 *  runs the SAME 3-screen wizard as create (per the requirement). */
import { useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { FiSettings } from 'react-icons/fi'
import ShiftAssignmentWizard from '@/components/attendance/ShiftAssignmentWizard'
import { apiFetch } from '@/components/company/useCompanyData'
import { useCompanyContextStore } from '@/store/companyContextStore'
import type { AssignmentRecord } from '@/lib/shift-assignment/model'

export default function EditShiftAssignmentPage() {
  const router = useRouter()
  const params = useSearchParams()
  const id = params.get('id')
  const companyId = useCompanyContextStore(s => s.effectiveCompanyId())

  const [record, setRecord] = useState<AssignmentRecord | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!id) { setError('Missing assignment id'); return }
    ;(async () => {
      try {
        const cid = companyId ? `&companyId=${companyId}` : ''
        const res = await apiFetch<{ assignments: AssignmentRecord[] }>(`/api/shift-assignments?id=${id}${cid}`)
        const rec = (res.assignments || [])[0]
        if (!rec) { setError('Assignment not found'); return }
        setRecord(rec)
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to load assignment')
      }
    })()
  }, [id, companyId])

  if (error) {
    return (
      <div className="thb-card p-8 text-center">
        <p className="text-sm font-medium text-thb-text-primary">{error}</p>
        <button
          onClick={() => router.push('/attendance/shift-assignments')}
          className="mt-4 px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50"
        >
          Back to Shift Assignments
        </button>
      </div>
    )
  }

  if (!record) {
    return (
      <div className="thb-card p-12 text-center">
        <FiSettings className="w-8 h-8 animate-spin text-teal-400 mx-auto" />
        <p className="text-sm text-thb-text-secondary mt-3">Loading assignment…</p>
      </div>
    )
  }

  return <ShiftAssignmentWizard mode="edit" editing={record} />
}
