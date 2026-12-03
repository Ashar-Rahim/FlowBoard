import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/sonner';
import { Specimen } from '../Section';

export function ToastDemo() {
  return (
    <Specimen title="Toast (sonner)">
      <Button variant="outline" onClick={() => toast('Card moved to Done')}>Default</Button>
      <Button variant="outline" onClick={() => toast.success('Board created', { description: 'Product roadmap is ready.' })}>
        Success
      </Button>
      <Button variant="outline" onClick={() => toast.error('Couldn’t save changes', { description: 'You appear to be offline.' })}>
        Error
      </Button>
      <Button variant="outline" onClick={() => toast.warning('Due date is in the past')}>Warning</Button>
      <Button
        variant="outline"
        onClick={() => toast('Card archived', { action: { label: 'Undo', onClick: () => toast.info('Restored') } })}
      >
        With undo
      </Button>
      <Button
        variant="outline"
        onClick={() =>
          toast.promise(new Promise((r) => setTimeout(r, 1500)), {
            loading: 'Uploading attachment…',
            success: 'Attachment uploaded',
            error: 'Upload failed',
          })
        }
      >
        Promise
      </Button>
    </Specimen>
  );
}
