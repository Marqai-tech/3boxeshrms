import { redirect } from 'next/navigation';

// /leave/reports/lop — REDIRECT to the main Leave Reports page.
// The standalone LOP report page was removed per user request. Any old
// bookmarks or cached links to this URL now redirect to /leave/reports
// so users land on the main reports page instead of a 404.
export default function LopReportRedirect() {
  redirect('/leave/reports');
}
