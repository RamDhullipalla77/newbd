import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import Dashboard from '../app/index';

describe('Dashboard screen', () => {
  it('renders correctly and loads projects', async () => {
    const { getByText } = render(<Dashboard />);
    await waitFor(() => {
      expect(getByText(/CoordViz/i)).toBeTruthy();
    });
  });
  // Add mock API and expand testing real API once hooked up
});
