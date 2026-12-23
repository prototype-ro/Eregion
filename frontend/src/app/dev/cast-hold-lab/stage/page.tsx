import { notFound } from "next/navigation";
import { LabStage } from "./LabStage";

export const metadata = { title: "Cast hold lab table" };

/** The table inside the cast hold lab's frame. A development page. It does not exist in a production build. */
export default function CastHoldLabStagePage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <LabStage />;
}
