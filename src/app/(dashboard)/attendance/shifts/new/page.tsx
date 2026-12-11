'use client'

/**
 * /attendance/shifts/new — Add Shift opens the Shift Creation wizard as a
 * FULL-PAGE screen (never a modal). The listing page's "+ Add Shift" button
 * navigates here; the wizard occupies the main content area with the normal
 * header/sidebar layout of the app.
 */

import { useRouter } from 'next/navigation'
import ShiftCreationWizard from '@/components/attendance/ShiftCreationWizard'

export default function NewShiftPage() {
  const router = useRouter()
  return (
    <ShiftCreationWizard
      onDone={() => {
        // saved → back to the listing screen, which shows the new shift
        router.push('/attendance/shifts')
      }}
    />
  )
}
