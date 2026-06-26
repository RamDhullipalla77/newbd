import React from 'react';
import { View, Text, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

type Props = {
    projectName?: string | null;
    message?: string;
};

export function WorkspaceLoadingScreen({ projectName, message = 'Syncing workspace…' }: Props) {
    return (
        <View
            style={{
                flex: 1,
                justifyContent: 'center',
                alignItems: 'center',
                backgroundColor: '#0F172A',
            }}
        >
            <View style={{ alignItems: 'center', gap: 14, paddingHorizontal: 40, maxWidth: 360 }}>
                <View
                    style={{
                        width: 52,
                        height: 52,
                        borderRadius: 14,
                        backgroundColor: '#1E293B',
                        borderWidth: 1,
                        borderColor: '#334155',
                        alignItems: 'center',
                        justifyContent: 'center',
                    }}
                >
                    <Ionicons name="map-outline" size={26} color="#818CF8" />
                </View>
                <Text
                    numberOfLines={2}
                    style={{
                        fontSize: 18,
                        fontWeight: '700',
                        color: '#F1F5F9',
                        textAlign: 'center',
                    }}
                >
                    {projectName?.trim() || 'Project workspace'}
                </Text>
                <ActivityIndicator size="large" color="#818CF8" style={{ marginTop: 4 }} />
                <Text style={{ fontSize: 13, color: '#64748B', fontWeight: '500', textAlign: 'center' }}>
                    {message}
                </Text>
            </View>
        </View>
    );
}
