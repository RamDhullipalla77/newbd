import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { User } from '@/types/index';
import { styles } from './styles';

export interface UserRowProps {
    user: User;
    currentUserId: string;
    onToggleAdmin: (u: User) => void;
    onToggleActive: (u: User) => void;
    onDelete: (u: User) => void;
    isMobile?: boolean;
}

export function UserRow({ user, currentUserId, onToggleAdmin, onToggleActive, onDelete, isMobile = false }: UserRowProps) {
    const isSelf = user.id === currentUserId;
    return (
        <View style={[styles.row, isMobile && styles.rowMobile]}>
            <View style={styles.rowInfo}>
                <View style={styles.avatarCircle}>
                    <Text style={styles.avatarText}>
                        {(user.full_name || user.email).charAt(0).toUpperCase()}
                    </Text>
                </View>
                <View style={styles.rowMeta}>
                    <Text style={styles.rowEmail} numberOfLines={1}>{user.email}</Text>
                    {user.full_name ? (
                        <Text style={styles.rowName} numberOfLines={1}>{user.full_name}</Text>
                    ) : null}
                    <View style={styles.badgeRow}>
                        {user.is_global_admin && (
                            <View style={styles.badgeAdmin}>
                                <Text style={styles.badgeText}>Admin</Text>
                            </View>
                        )}
                        {!user.is_active && (
                            <View style={styles.badgeInactive}>
                                <Text style={styles.badgeText}>Inactive</Text>
                            </View>
                        )}
                        {isSelf && (
                            <View style={styles.badgeSelf}>
                                <Text style={styles.badgeText}>You</Text>
                            </View>
                        )}
                    </View>
                </View>
            </View>
            <View style={[styles.rowActions, isMobile && styles.rowActionsMobile]}>
                <TouchableOpacity
                    style={[styles.actionBtn, user.is_global_admin ? styles.actionBtnActive : styles.actionBtnGhost]}
                    onPress={() => onToggleAdmin(user)}
                    disabled={isSelf}
                >
                    <Ionicons name="shield-checkmark-outline" size={15} color={user.is_global_admin ? '#FFF' : '#94A3B8'} />
                </TouchableOpacity>
                <TouchableOpacity
                    style={[styles.actionBtn, !user.is_active ? styles.actionBtnWarn : styles.actionBtnGhost]}
                    onPress={() => onToggleActive(user)}
                    disabled={isSelf}
                >
                    <Ionicons
                        name={user.is_active ? 'checkmark-circle-outline' : 'ban-outline'}
                        size={15}
                        color={!user.is_active ? '#FFF' : '#94A3B8'}
                    />
                </TouchableOpacity>
                {!isSelf && (
                    <TouchableOpacity
                        style={[styles.actionBtn, styles.actionBtnDanger]}
                        onPress={() => onDelete(user)}
                    >
                        <Ionicons name="trash-outline" size={15} color="#FFF" />
                    </TouchableOpacity>
                )}
            </View>
        </View>
    );
}
