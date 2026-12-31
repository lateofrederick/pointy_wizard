/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ImportModal } from '../shell/ImportModal';
import { PipelineList } from '../app/PipelineList';
import { api, ApiError, type SessionUser } from '../../lib/api';
import { ThemeProvider } from '../../lib/theme';
import { SessionProvider } from '../../lib/session';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/pipelines',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      createPipeline: vi.fn(),
      listPipelines: vi.fn(),
      deletePipeline: vi.fn(),
    },
  };
});

const user: SessionUser = { id: 'usr_1', email: 'test@pointy.dev', name: 'Tester' };

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ImportModal', () => {
  it('renders modal with header, tabs, and actions', () => {
    const onClose = vi.fn();
    render(<ImportModal onClose={onClose} />);

    const dialog = screen.getByRole('dialog', { name: 'Import .pointy pipeline' });
    expect(dialog).toBeDefined();

    expect(within(dialog).getByText('Import .pointy pipeline')).toBeDefined();
    expect(within(dialog).getByRole('tab', { name: /Upload file/ })).toBeDefined();
    expect(within(dialog).getByRole('tab', { name: /Paste source/ })).toBeDefined();

    const importButton = within(dialog).getByRole('button', { name: /Import pipeline/ });
    expect(importButton).toBeDefined();
    expect((importButton as HTMLButtonElement).disabled).toBe(true);

    const cancelButton = within(dialog).getByRole('button', { name: 'Cancel' });
    expect(cancelButton).toBeDefined();
  });

  it('closes on Cancel click, Close button click, and Escape key', () => {
    const onClose = vi.fn();
    render(<ImportModal onClose={onClose} />);

    // Cancel button
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    // Close '✕' button
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);

    // Escape key
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(3);

    // Click on scrim (backdrop)
    const scrim = screen.getByRole('dialog').parentElement!;
    fireEvent.mouseDown(scrim);
    expect(onClose).toHaveBeenCalledTimes(4);
  });

  it('switches between Upload and Paste tabs', () => {
    render(<ImportModal onClose={vi.fn()} />);

    expect(screen.getByRole('region', { name: 'File upload dropzone' })).toBeDefined();
    expect(screen.queryByLabelText('Pointy source code')).toBeNull();

    // Switch to Paste tab
    fireEvent.click(screen.getByRole('tab', { name: /Paste source/ }));
    expect(screen.getByLabelText('Pointy source code')).toBeDefined();
    expect(screen.queryByRole('region', { name: 'File upload dropzone' })).toBeNull();

    // Switch back to Upload tab
    fireEvent.click(screen.getByRole('tab', { name: /Upload file/ }));
    expect(screen.getByRole('region', { name: 'File upload dropzone' })).toBeDefined();
  });

  describe('Paste source mode & live validation', () => {
    it('shows syntax error callout on malformed Pointy source', () => {
      render(<ImportModal onClose={vi.fn()} initialMode="paste" />);

      const textarea = screen.getByLabelText('Pointy source code');
      fireEvent.change(textarea, { target: { value: 'Extract -> -> Transform' } });

      // Error callout should appear
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain('Syntax error');
      expect(alert.textContent).toContain('line 1');

      // Import button must be disabled
      const importButton = screen.getByRole('button', { name: /Import pipeline/ });
      expect((importButton as HTMLButtonElement).disabled).toBe(true);
    });

    it('validates correct source, shows event count and derives pipeline name', () => {
      render(<ImportModal onClose={vi.fn()} initialMode="paste" />);

      const textarea = screen.getByLabelText('Pointy source code');
      fireEvent.change(textarea, {
        target: {
          value: '# data-sync.pointy\n@version: "1.0.0"\n\nRestApi -> TransformPayload -> SendWebhook',
        },
      });

      // Derives name from header
      const nameInput = screen.getByLabelText('Pipeline name') as HTMLInputElement;
      expect(nameInput.value).toBe('data-sync');

      // Shows valid status with event count
      expect(screen.getByText(/✓ Valid Pointy \(3 events\)/)).toBeDefined();

      // Import button is enabled
      const importButton = screen.getByRole('button', { name: /Import pipeline/ });
      expect((importButton as HTMLButtonElement).disabled).toBe(false);
    });

    it('shows semantic error when undeclared variables are used', () => {
      render(<ImportModal onClose={vi.fn()} initialMode="paste" />);

      const textarea = screen.getByLabelText('Pointy source code');
      fireEvent.change(textarea, {
        target: {
          value: 'StepA[timeout=$UNDEFINED_VAR]',
        },
      });

      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain('Semantic error in pipeline');
      expect(alert.textContent).toContain('$UNDEFINED_VAR is used but never declared');

      const importButton = screen.getByRole('button', { name: /Import pipeline/ });
      expect((importButton as HTMLButtonElement).disabled).toBe(true);
    });

    it('shows warning when local events lack definition but permits import', () => {
      render(<ImportModal onClose={vi.fn()} initialMode="paste" />);

      const textarea = screen.getByLabelText('Pointy source code');
      fireEvent.change(textarea, {
        target: {
          value: '# test-warn.pointy\nLocalEventA -> LocalEventB',
        },
      });

      // Valid chip + warning chip
      expect(screen.getByText(/✓ Valid Pointy \(2 events\)/)).toBeDefined();
      expect(screen.getByText(/2 warnings/)).toBeDefined();

      // Warnings do not disable import
      const importButton = screen.getByRole('button', { name: /Import pipeline/ });
      expect((importButton as HTMLButtonElement).disabled).toBe(false);
    });

    it('permits importing .pointy files with external namespaces (hub::) and restores embedded layout', () => {
      const onImportDoc = vi.fn();
      render(
        <ImportModal
          onClose={vi.fn()}
          onImportDoc={onImportDoc}
          initialMode="paste"
        />,
      );

      const textarea = screen.getByLabelText('Pointy source code');
      fireEvent.change(textarea, {
        target: {
          value:
            '# hub-demo.pointy\nhub::RestApiExtract -> ValidateProfile\n# @pointy-layout: {"occ_hub__RestApiExtract_0":[40,90],"occ_local__ValidateProfile_0":[340,180]}\n',
        },
      });

      expect(screen.getByText(/✓ Valid Pointy \(2 events\)/)).toBeDefined();
      expect(screen.getByText('✓ Layout preserved')).toBeDefined();

      const importButton = screen.getByRole('button', { name: /Import pipeline/ });
      expect((importButton as HTMLButtonElement).disabled).toBe(false);

      fireEvent.click(importButton);
      expect(onImportDoc).toHaveBeenCalledTimes(1);
      const [doc] = onImportDoc.mock.calls[0];
      expect(doc.layout['occ_hub__RestApiExtract_0']).toEqual({ x: 40, y: 90 });
      expect(doc.layout['occ_local__ValidateProfile_0']).toEqual({ x: 340, y: 180 });
    });
  });

  describe('File upload mode', () => {
    it('reads dropped file, validates AST, and derives pipeline name', async () => {
      render(<ImportModal onClose={vi.fn()} initialMode="upload" />);

      const file = new File(
        ['# payments.pointy\nValidateCard -> ChargeCard -> SendReceipt'],
        'payments.pointy',
        { type: 'text/plain' },
      );

      const dropzone = screen.getByRole('region', { name: 'File upload dropzone' });
      fireEvent.drop(dropzone, {
        dataTransfer: { files: [file] },
      });

      await waitFor(() => {
        expect(screen.getByText('payments.pointy')).toBeDefined();
      });

      const nameInput = screen.getByLabelText('Pipeline name') as HTMLInputElement;
      expect(nameInput.value).toBe('payments');

      expect(screen.getByText(/✓ Valid Pointy \(3 events\)/)).toBeDefined();
      const importButton = screen.getByRole('button', { name: /Import pipeline/ });
      expect((importButton as HTMLButtonElement).disabled).toBe(false);
    });

    it('handles file picker selection input', async () => {
      render(<ImportModal onClose={vi.fn()} initialMode="upload" />);

      const file = new File(
        ['FetchData -> ProcessData'],
        'etl_job.pty',
        { type: 'text/plain' },
      );

      const fileInput = screen.getByLabelText('Upload .pointy file');
      fireEvent.change(fileInput, {
        target: { files: [file] },
      });

      await waitFor(() => {
        expect(screen.getByText('etl_job.pty')).toBeDefined();
      });

      const nameInput = screen.getByLabelText('Pipeline name') as HTMLInputElement;
      expect(nameInput.value).toBe('etl_job');

      expect(screen.getByText(/✓ Valid Pointy \(2 events\)/)).toBeDefined();
    });
  });

  describe('Import execution', () => {
    it('invokes onImportDoc callback directly when provided (in-editor flow)', () => {
      const onImportDoc = vi.fn();
      const onClose = vi.fn();
      render(
        <ImportModal
          onClose={onClose}
          onImportDoc={onImportDoc}
          initialMode="paste"
          initialSource={'# direct-doc.pointy\nA -> B'}
        />,
      );

      const importButton = screen.getByRole('button', { name: /Import pipeline/ });
      expect((importButton as HTMLButtonElement).disabled).toBe(false);
      fireEvent.click(importButton);

      expect(onImportDoc).toHaveBeenCalledTimes(1);
      const [doc, source] = onImportDoc.mock.calls[0];
      expect(doc.name).toBe('direct-doc');
      expect(source).toContain('A -> B');
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('calls api.createPipeline and navigates on success (server flow)', async () => {
      vi.mocked(api.createPipeline).mockResolvedValueOnce({
        pipeline: {
          id: 'pln_new123',
          name: 'orders-pipeline',
          preview: 'A -> B',
          eventCount: 2,
          mode: 'CFG',
          errorCount: 0,
          warningCount: 0,
          updatedAt: '2026-10-31T16:00:00Z',
        },
      });

      const onClose = vi.fn();
      render(
        <ImportModal
          onClose={onClose}
          initialMode="paste"
          initialSource={'# orders-pipeline.pointy\nA -> B'}
        />,
      );

      const importButton = screen.getByRole('button', { name: /Import pipeline/ });
      fireEvent.click(importButton);

      await waitFor(() => {
        expect(api.createPipeline).toHaveBeenCalledWith({
          name: 'orders-pipeline',
          source: '# orders-pipeline.pointy\nA -> B',
          layout: {},
          definitions: {},
          sources: [],
        });
      });

      expect(push).toHaveBeenCalledWith('/pipelines/pln_new123');
      expect(onClose).toHaveBeenCalled();
    });

    it('triggers import via Cmd+Enter / Ctrl+Enter shortcut', async () => {
      vi.mocked(api.createPipeline).mockResolvedValueOnce({
        pipeline: {
          id: 'pln_key123',
          name: 'shortcut-pipeline',
          preview: 'A -> B',
          eventCount: 2,
          mode: 'CFG',
          errorCount: 0,
          warningCount: 0,
          updatedAt: '2026-10-31T16:00:00Z',
        },
      });

      render(
        <ImportModal
          onClose={vi.fn()}
          initialMode="paste"
          initialSource={'# shortcut-pipeline.pointy\nA -> B'}
        />,
      );

      fireEvent.keyDown(window, { key: 'Enter', metaKey: true });

      await waitFor(() => {
        expect(api.createPipeline).toHaveBeenCalled();
      });
      expect(push).toHaveBeenCalledWith('/pipelines/pln_key123');
    });

    it('displays error callout when api.createPipeline fails', async () => {
      vi.mocked(api.createPipeline).mockRejectedValueOnce(
        new ApiError('Pipeline with this name already exists in your workspace.', 400),
      );

      render(
        <ImportModal
          onClose={vi.fn()}
          initialMode="paste"
          initialSource={'# existing.pointy\nA -> B'}
        />,
      );

      const importButton = screen.getByRole('button', { name: /Import pipeline/ });
      fireEvent.click(importButton);

      await waitFor(() => {
        const errorAlert = screen.getByRole('alert');
        expect(errorAlert.textContent).toContain('Import failed');
        expect(errorAlert.textContent).toContain('already exists');
      });
    });
  });
});

describe('PipelineList import integration', () => {
  beforeEach(() => {
    vi.mocked(api.listPipelines).mockResolvedValue({
      pipelines: [
        {
          id: 'pln_1',
          name: 'existing-job',
          preview: 'Extract -> Load',
          eventCount: 2,
          mode: 'CFG',
          errorCount: 0,
          warningCount: 0,
          updatedAt: '2026-10-31T15:00:00Z',
        },
      ],
    });
  });

  it('clicking ↑ Import .pointy button opens ImportModal', async () => {
    render(
      <ThemeProvider>
        <SessionProvider user={user}>
          <PipelineList user={user} />
        </SessionProvider>
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('existing-job.pointy')).toBeDefined();
    });

    const importButton = screen.getByRole('button', { name: /Import \.pointy/ });
    fireEvent.click(importButton);

    const dialog = screen.getByRole('dialog', { name: 'Import .pointy pipeline' });
    expect(dialog).toBeDefined();

    // Closing the modal closes it
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
