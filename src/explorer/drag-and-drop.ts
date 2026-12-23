import * as vscode from 'vscode';
import { TKTreeItem } from './tree-provider';
import { Configuration } from '../configuration/configuration';
import { ACTIVITY_VIEW_ID, constants } from '../utils/constants';
import { MovableItem, moveTreeItem, toMovableItem } from '../utils/move-tree-item';
import { showErrorMessageWithDetail } from '../utils/utils';

var mimeType = `application/vnd.code.tree.${ACTIVITY_VIEW_ID.toLowerCase()}`;

export class TreeDragAndDropController implements vscode.TreeDragAndDropController<TKTreeItem> {
  readonly dragMimeTypes = [mimeType];
  readonly dropMimeTypes = [mimeType];

  handleDrag([item]: readonly TKTreeItem[], dataTransfer: vscode.DataTransfer) {
    const source = toMovableItem(item);
    if (source) {
      dataTransfer.set(mimeType, new vscode.DataTransferItem(JSON.stringify({ scopeId: item.scopeId, source })));
    }
  }
  async handleDrop(targetItem: TKTreeItem | undefined, dataTransfer: vscode.DataTransfer) {
    try {
      const text = await dataTransfer.get(mimeType)?.asString();
      const target = toMovableItem(targetItem);
      if (!text || !target) {
        return;
      }
      const { scopeId, source } = JSON.parse(text) as { scopeId?: string; source: MovableItem };
      if (scopeId !== targetItem!.scopeId) {
        vscode.window.showInformationMessage(constants.dropOtherProject);
        return;
      }
      const configuration = await Configuration.resolve(targetItem);
      const sessions = (await configuration?.load())?.sessions;
      const moved = sessions && moveTreeItem(sessions, source, target);
      if (moved) {
        await configuration!.save({ sessions: moved });
      }
    } catch (error) {
      showErrorMessageWithDetail(constants.dropFailed, error);
    }
  }
}
