import { ROOT_TAB_LABELS, isRootTabPinned, type RootTab } from "./rootTabs";

export default function RootTabLabel({ tab }: { tab: RootTab }) {
  return (
    <>
      {ROOT_TAB_LABELS[tab]}
      {isRootTabPinned(tab) ? (
        <span className="root-tab-pin" aria-hidden="true">
          *
        </span>
      ) : null}
    </>
  );
}
