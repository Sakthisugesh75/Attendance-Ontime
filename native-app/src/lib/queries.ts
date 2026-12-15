import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { api } from "./api";
import { useLiveConnected } from "./live";
import type {
  Approvals,
  CalendarDay,
  MonthTotals,
  Me,
  MyReports,
  MyRequests,
  NotificationRow,
  RequestDetail,
  TeamReports,
  Today,
} from "./types";

/**
 * Server data, cached by React Query. Screens refetch on focus (when stale), on pull-to-refresh and
 * when the live stream says their data changed (lib/live.ts). Without a live connection the busy
 * screens poll instead (only while the app is in front).
 */
const usePoll = (withoutLive: number, withLive: number | false = false) =>
  useLiveConnected() ? withLive : withoutLive;

/**
 * Refetch when a screen comes back into view, but only data older than its staleTime, and never
 * on top of a request already running (the first focus would otherwise fetch everything twice).
 */
export function useRefreshOnFocus(queryKey: QueryKey, enabled = true) {
  const queryClient = useQueryClient();
  const key = JSON.stringify(queryKey);
  useFocusEffect(
    useCallback(() => {
      if (enabled)
        queryClient.refetchQueries(
          {
            queryKey: JSON.parse(key) as QueryKey,
            type: "active",
            stale: true,
          },
          { cancelRefetch: false },
        );
    }, [enabled, key, queryClient]),
  );
}
export const useMe = () =>
  useQuery({
    queryKey: ["me"],
    queryFn: () => api<Me>("/me"),
    staleTime: 60_000,
  });

export const useToday = (enabled = true) => {
  const refetchInterval = usePoll(30_000, 5 * 60_000);
  return useQuery({
    queryKey: ["today"],
    queryFn: () => api<Today>("/today"),
    enabled,
    refetchInterval,
  });
};

export const useMonth = (month: string, enabled = true) =>
  useQuery({
    queryKey: ["attendance", month],
    queryFn: () =>
      api<{ month: string; days: CalendarDay[]; totals?: MonthTotals }>(
        `/attendance?month=${month}`,
      ),
    enabled,
  });

export const useMyRequests = (enabled = true) => {
  const refetchInterval = usePoll(60_000);
  return useQuery({
    queryKey: ["requests"],
    queryFn: () => api<MyRequests>("/requests"),
    enabled,
    refetchInterval,
  });
};

export const useRequest = (id: number) =>
  useQuery({
    queryKey: ["request", id],
    queryFn: () =>
      api<{ ok: true; detail: RequestDetail }>(`/requests/${id}`).then(
        (r) => r.detail,
      ),
  });

export const useApprovals = (status: string, enabled = true) => {
  const refetchInterval = usePoll(45_000);
  return useQuery({
    queryKey: ["approvals", status],
    queryFn: () => api<Approvals>(`/approvals?status=${status}`),
    enabled,
    refetchInterval,
  });
};

export const useReports = (enabled = true) =>
  useQuery({
    queryKey: ["reports"],
    queryFn: () => api<MyReports>("/reports"),
    enabled,
  });

/**
 * The team's daily reports for one day (reviewers). "" = today. Daily reports send no live signal,
 * so this polls even while the live stream is connected (every 2 minutes then).
 */
export const useTeamReports = (date: string, enabled = true) => {
  const refetchInterval = usePoll(60_000, 2 * 60_000);
  return useQuery({
    queryKey: ["team-reports", date],
    queryFn: () =>
      api<TeamReports>(`/reports/team${date ? `?date=${date}` : ""}`),
    enabled,
    refetchInterval,
  });
};

export const useNotifications = () => {
  const refetchInterval = usePoll(60_000);
  return useQuery({
    queryKey: ["notifications"],
    queryFn: () =>
      api<{ rows: NotificationRow[]; unread: number; more: boolean }>(
        "/notifications",
      ),
    refetchInterval,
  });
};
