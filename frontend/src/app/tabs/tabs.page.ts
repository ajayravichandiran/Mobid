
import { Component } from '@angular/core';
import { inject } from '@angular/core';
import { NotificationService } from '../core/services/notification.service';
import {
  IonTabs,
  IonTabBar,
  IonTabButton,
  IonIcon,
  IonLabel
} from '@ionic/angular';

import { addIcons } from 'ionicons';

import {
  homeOutline,
  searchOutline,
  addCircleOutline,
  hammerOutline,
  personOutline
} from 'ionicons/icons';

@Component({
  selector: 'app-tabs',
  templateUrl: 'tabs.page.html',
  styleUrls: ['tabs.page.scss'],
  imports: [
    IonTabs,
    IonTabBar,
    IonTabButton,
    IonIcon,
    IonLabel
  ],
})
export class TabsPage {
  readonly notifications = inject(NotificationService);
  constructor() {
    addIcons({
      homeOutline,
      searchOutline,
      addCircleOutline,
      hammerOutline,
      personOutline
    });
  }
}
