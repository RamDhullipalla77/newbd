import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { ProjectMemberDetail } from '@/types/index';
import { styles } from './styles';

export function MemberRow({
    member,
    onRemove,
    onChangeRole,
    isMobile = false,
}: {
    member: ProjectMemberDetail;
    onRemove: (m: ProjectMemberDetail) => void;
    onChangeRole: (m: ProjectMemberDetail, role: 'admin' | 'member') => void;
    isMobile?: boolean;
}) {
    return (
        <View style={[styles.row, isMobile && styles.rowMobile]}>
            <View style={styles.rowInfo}>
                <View style={styles.avatarCircle}>
                    <Text style={styles.avatarText}>
                        {(member.full_name || member.email).charAt(0).toUpperCase()}
                    </Text>
                </View>
                <View style={styles.rowMeta}>
                    <Text style={styles.rowEmail} numberOfLines={1}>{member.email}</Text>
                    {member.full_name ? (
                        <Text style={styles.rowName} numberOfLines={1}>{member.full_name}</Text>
                    ) : null}
                    <View style={styles.badgeRow}>
                        <View style={member.role === 'admin' ? styles.badgeAdmin : styles.badgeMember}>
                            <Text style={styles.badgeText}>{member.role}</Text>
                        </View>
                        {!member.is_active && (
                            <View style={styles.badgeInactive}>
                                <Text style={styles.badgeText}>Inactive</Text>
                            </View>
                        )}
                    </View>
                </View>
            </View>
            <View style={[styles.rowActions, isMobile && styles.rowActionsMobile]}>
                <TouchableOpacity
                    style={[styles.actionBtn, styles.actionBtnGhost]}
                    onPress={() => onChangeRole(member, member.role === 'admin' ? 'member' : 'admin')}
                >
                    <Ionicons name="swap-horizontal-outline" size={15} color="#94A3B8" />
                </TouchableOpacity>
                <TouchableOpacity
                    style={[styles.actionBtn, styles.actionBtnDanger]}
                    onPress={() => onRemove(member)}
                >
                    <Ionicons name="remove-circle-outline" size={15} color="#FFF" />
                </TouchableOpacity>
            </View>
        </View>
    );
}
