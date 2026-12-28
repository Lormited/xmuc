import type { GlobalSettings } from './learning';

type StyleKey = Extract<keyof GlobalSettings, `${string}Style`>;
function options<K extends StyleKey>(key: K, labels: Record<GlobalSettings[K], string>) {
  return { key, labels, currentLabel: (settings: GlobalSettings) => labels[settings[key]] };
}

export const styleSheets = {
  'debug-choice': { title: '账号卡片', icon: 'card-outline', height: 308, developerOnly: true,
    action: { label: '查看效果', target: '/profile' },
    ...options('accountCardStyle', { original: '原版 · 学号在上', stacked: '新版 · 学号在下' }) },
  'course-styles': { title: '课程样式', icon: 'albums-outline', height: 500,
    ...options('courseStyle', { grid: '双列卡片', list: '留白列表' }) },
  'list-styles': { title: '作业样式', icon: 'list-outline', height: 610,
    ...options('listStyle', { space: '留白', soft: '独立浅底', group: '整组卡片' }) },
  'conflict-styles': { title: '冲突课程样式', icon: 'layers-outline', height: 310,
    action: { label: '查看课表', target: '/schedule' },
    ...options('conflictStyle', { fold: '交错', stack: '重叠' }) },
} as const;
