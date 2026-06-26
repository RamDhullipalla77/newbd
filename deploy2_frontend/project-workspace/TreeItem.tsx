// ─────────────────────────────────────────────
//  TreeItem — recursive hierarchy tree node
// ─────────────────────────────────────────────
import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { TreeNode } from '@/types/index';
import { styles } from './styles';

export function TreeItem({
    node,
    depth = 0,
    pathLabels = [],
    onSelectAsset,
    selectedAssetId,
    forcedOpenKeys,
    scrollInnerHandle,
    onRequestScrollToY,
    onBranchContextMenu,
}: {
    node: TreeNode;
    depth?: number;
    /** Labels from root → this branch (non-asset nodes only). */
    pathLabels?: string[];
    onSelectAsset: (id: string) => void;
    selectedAssetId?: string;
    forcedOpenKeys?: Set<string>;
    scrollInnerHandle?: number | null;
    onRequestScrollToY?: (y: number, assetId: string) => void;
    onBranchContextMenu?: (pathLabels: string[], position: { x: number; y: number }) => void;
}) {
    const [expanded, setExpanded] = useState(depth < 2);

    useEffect(() => {
        if (forcedOpenKeys && forcedOpenKeys.has(node.key)) {
            setExpanded(true);
        }
    }, [forcedOpenKeys]);

    const hasChildren = node.children && node.children.length > 0;
    const isAsset = node.type === 'asset';
    const isSelected = isAsset && node.asset_id === selectedAssetId;

    const levelColors: string[] = ['#818CF8', '#34D399', '#F59E0B', '#3B82F6', '#A78BFA', '#EC4899', '#14B8A6'];
    const levelIcons: string[] = ['map-outline', 'home-outline', 'construct-outline', 'bulb-outline', 'grid-outline', 'layers-outline'];

    const depthIdx = isAsset ? 0 : depth;
    const color = isAsset ? (node.color || '#94A3B8') : (levelColors[depthIdx % levelColors.length]);
    const icon = isAsset ? 'radio-button-on' : (levelIcons[depthIdx % levelIcons.length]);

    const branchPath = isAsset ? pathLabels : [...pathLabels, node.label];
    const childPathLabels = isAsset ? pathLabels : branchPath;

    return (
        <View>
            <View
                {...(Platform.OS === 'web' && !isAsset && onBranchContextMenu ? {
                    onContextMenu: (e: any) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onBranchContextMenu(branchPath, { x: e.clientX, y: e.clientY });
                    },
                } : {})}
            >
            <TouchableOpacity
                {...(isAsset && node.asset_id ? { nativeID: `tree-row-${node.asset_id}` } as any : {})}
                style={[
                    styles.treeItem,
                    { paddingLeft: 12 + depth * 16 },
                    isSelected && styles.treeItemSelected,
                ]}
                ref={(r) => {
                    (node as any).__rowRef = r;
                }}
                onPress={() => {
                    if (isAsset && node.asset_id) onSelectAsset(node.asset_id);
                    else setExpanded(!expanded);
                }}
                activeOpacity={0.7}
            >
                {hasChildren && !isAsset ? (
                    <Ionicons
                        name={expanded ? 'chevron-down' : 'chevron-forward'}
                        size={14} color="#64748B" style={{ width: 18 }}
                    />
                ) : (<View style={{ width: 18 }} />)}
                <Ionicons name={icon as any} size={isAsset ? 10 : 16} color={color} />
                <Text
                    style={[
                        styles.treeLabel,
                        isAsset && styles.treeLeafLabel,
                        isSelected && styles.treeLabelSelected,
                    ]}
                    numberOfLines={1}
                >
                    {node.label}
                </Text>
                {!isAsset && node.asset_count > 0 && (
                    <View style={styles.treeBadge}>
                        <Text style={styles.treeBadgeText}> {node.asset_count} </Text>
                    </View>
                )}
                {isAsset && node.has_coordinates && (
                    <Ionicons name="locate" size={12} color="#22C55E" />
                )}
            </TouchableOpacity>
            </View>
            {expanded && hasChildren && node.children.map((child) => (
                <TreeItem
                    key={child.key} node={child} depth={depth + 1}
                    pathLabels={childPathLabels}
                    onSelectAsset={onSelectAsset} selectedAssetId={selectedAssetId}
                    forcedOpenKeys={forcedOpenKeys}
                    scrollInnerHandle={scrollInnerHandle}
                    onRequestScrollToY={onRequestScrollToY}
                    onBranchContextMenu={onBranchContextMenu}
                />
            ))}
        </View>
    );
}
