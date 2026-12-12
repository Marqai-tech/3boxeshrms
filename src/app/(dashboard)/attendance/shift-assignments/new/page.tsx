'use client'

/** Add Assignment → this dedicated page (never the wizard embedded below
 *  the listing). The 3-screen flow lives in ShiftAssignmentWizard. */
import ShiftAssignmentWizard from '@/components/attendance/ShiftAssignmentWizard'

export default function NewShiftAssignmentPage() {
  return <ShiftAssignmentWizard mode="create" />
}
